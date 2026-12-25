/**
 * Every kind of input an LLD comes in: draw.io (plain, compressed, inside PNG / SVG), Visio,
 * PowerPoint shapes, Excel sheets, Word with pictures / SmartArt, screenshots and PDF.
 */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { zipSync, strToU8, deflateSync } from 'fflate';
import { readDocumentBytes, readDocumentFile, supportedExtensions } from '../src/docs/documentReader';
import { parseDrawio, drawioFromPng, sniffImage } from '../src/docs/diagramReader';
import { replaceImageMarkers, describedBlock, notReadBlock } from '../src/ai/describe';

// A Azure Data Factory box holding two workflows, a queue outside it, a token service and a dashed reply.
const MODEL = `<mxGraphModel><root>
<mxCell id="0"/><mxCell id="1" parent="0"/>
<mxCell id="la" value="Azure Data Factory la-lims-int" style="rounded=0;whiteSpace=wrap;container=1;" vertex="1" parent="1"><mxGeometry x="200" y="40" width="420" height="300" as="geometry"/></mxCell>
<mxCell id="w1" value="wf-process-inspection-lot-req" style="rounded=1;" vertex="1" parent="la"><mxGeometry x="20" y="40" width="160" height="60" as="geometry"/></mxCell>
<mxCell id="w2" value="wf-get-solace-token" style="rounded=1;" vertex="1" parent="la"><mxGeometry x="220" y="40" width="160" height="60" as="geometry"/></mxCell>
<mxCell id="q" value="sbq-inspection-lot" style="shape=mxgraph.azure.service_bus_queues;" vertex="1" parent="1"><mxGeometry x="20" y="80" width="100" height="60" as="geometry"/></mxCell>
<mxCell id="sol" value="Solace" style="rounded=0;" vertex="1" parent="1"><mxGeometry x="700" y="80" width="100" height="60" as="geometry"/></mxCell>
<mxCell id="e1" value="1. receive" style="endArrow=classic;" edge="1" parent="1" source="q" target="w1"><mxGeometry relative="1" as="geometry"/></mxCell>
<mxCell id="e2" value="get token" style="endArrow=classic;" edge="1" parent="1" source="w1" target="w2"><mxGeometry relative="1" as="geometry"/></mxCell>
<mxCell id="e3" value="2. publish" style="endArrow=classic;" edge="1" parent="1" source="w1" target="sol"><mxGeometry relative="1" as="geometry"/></mxCell>
<mxCell id="e4" value="ack" style="endArrow=classic;dashed=1;" edge="1" parent="1" source="sol" target="w1"><mxGeometry relative="1" as="geometry"/></mxCell>
</root></mxGraphModel>`;

const MXFILE = `<mxfile host="app.diagrams.net"><diagram id="p1" name="LIMS flow">${MODEL}</diagram></mxfile>`;

function assertLimsDiagram(text: string): void {
    assert.match(text, /### Diagram/);
    assert.match(text, /Azure Data Factory la-lims-int/);
    // Both workflows are listed inside the Azure Data Factory box (indented under it).
    const box = text.indexOf('Azure Data Factory la-lims-int');
    assert.ok(text.indexOf('wf-process-inspection-lot-req', box) > box);
    assert.ok(text.indexOf('wf-get-solace-token', box) > box);
    assert.match(text, /sbq-inspection-lot[^\n]*→[^\n]*wf-process-inspection-lot-req|sbq-inspection-lot → \[1\. receive\]/);
    assert.match(text, /get token/);
    assert.match(text, /⇢/, 'dashed arrow is marked');
}

/** A PNG with one text chunk (CRC not checked by the reader). */
function pngWithText(keyword: string, value: string, padTo = 0): Uint8Array {
    const chunk = (type: string, data: Uint8Array) => {
        const out = new Uint8Array(12 + data.length);
        const dv = new DataView(out.buffer);
        dv.setUint32(0, data.length);
        out.set(strToU8(type), 4);
        out.set(data, 8);
        return out;
    };
    const ihdr = new Uint8Array(13);
    new DataView(ihdr.buffer).setUint32(0, 10);
    new DataView(ihdr.buffer).setUint32(4, 10);
    ihdr[8] = 8; ihdr[9] = 6;
    const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr)];
    if (keyword) { parts.push(chunk('tEXt', strToU8(`${keyword}\u0000${value}`, true))); }
    if (padTo) { parts.push(chunk('IDAT', new Uint8Array(padTo))); }
    parts.push(chunk('IEND', new Uint8Array(0)));
    const total = parts.reduce((n, p) => n + p.length, 0);
    const buf = new Uint8Array(total);
    let o = 0;
    for (const p of parts) { buf.set(p, o); o += p.length; }
    return buf;
}

const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

test('every input format is offered in the file picker', () => {
    const exts = supportedExtensions();
    for (const e of ['docx', 'pdf', 'pptx', 'xlsx', 'drawio', 'vsdx', 'svg', 'png', 'jpg', 'md']) { assert.ok(exts.includes(e), e); }
});

test('draw.io file: boxes, what is inside them and the arrows', () => {
    const r = readDocumentBytes('lims.drawio', strToU8(MXFILE));
    assert.equal(r.kind, 'diagram');
    assert.equal(r.source, 'draw.io');
    assert.equal(r.images.length, 0);
    assertLimsDiagram(r.text);
});

test('compressed draw.io page (deflate + base64) reads the same', () => {
    const packed = Buffer.from(deflateSync(strToU8(encodeURIComponent(MODEL)))).toString('base64');
    const r = readDocumentBytes('lims.drawio', strToU8(`<mxfile><diagram name="LIMS flow">${packed}</diagram></mxfile>`));
    assertLimsDiagram(r.text);
});

test('draw.io PNG export: the diagram data inside the picture is read without the AI', () => {
    const png = pngWithText('mxfile', encodeURIComponent(MXFILE));
    assert.equal(sniffImage(png), 'image/png');
    assert.ok(drawioFromPng(png));
    const r = readDocumentBytes('lims.drawio.png', png);
    assert.equal(r.kind, 'diagram');
    assert.equal(r.images.length, 0);
    assertLimsDiagram(r.text);
});

test('draw.io SVG export is read from its content attribute; a plain SVG gives its labels', () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" content="${escapeXml(MXFILE)}"><g/></svg>`;
    const r = readDocumentBytes('lims.drawio.svg', strToU8(svg));
    assert.equal(r.kind, 'diagram');
    assertLimsDiagram(r.text);
    const plain = readDocumentBytes('arch.svg', strToU8('<svg><text x="1" y="2">APIM</text><text>Solace</text></svg>'));
    assert.match(plain.text, /APIM\nSolace/);
    assert.match(plain.notes.join(' '), /Only the labels/);
});

test('a screenshot is handed to the AI as a picture; a PDF as a whole document', () => {
    const shot = readDocumentBytes('architecture.png', pngWithText('', '', 100));
    assert.equal(shot.kind, 'picture');
    assert.equal(shot.images.length, 1);
    assert.equal(shot.images[0].mime, 'image/png');
    assert.equal(shot.text, `[[IMAGE:${shot.images[0].id}]]`);

    const pdf = readDocumentBytes('LLD.pdf', strToU8('%PDF-1.7\n1 0 obj\n'));
    assert.equal(pdf.kind, 'pdf');
    assert.equal(pdf.images[0].mime, 'application/pdf');

    assert.throws(() => readDocumentBytes('old.doc', strToU8('x')), /save it as \.docx/);
    assert.throws(() => readDocumentBytes('scan.tiff', strToU8('II*\u0000')), /PNG/);
});

test('picture markers are replaced by the AI transcription or a not-read note', () => {
    const text = 'Intro\n[[IMAGE:img-1]]\nMiddle\n[[IMAGE:img-2]]';
    const out = replaceImageMarkers(text, new Map([['img-1', describedBlock('image1.png', 'BOXES: …', 'Claude')]]), id => notReadBlock(id, 'skipped'));
    assert.match(out, /### Picture image1\.png \(described by AI — Claude/);
    assert.match(out, /\[Picture img-2 — not read: skipped\]/);
    assert.doesNotMatch(out, /\[\[IMAGE:/);
});

test('Visio: shapes, a container and connectors with arrow heads', () => {
    const page = `<PageContents xmlns="http://schemas.microsoft.com/office/visio/2012/main"><Shapes>
<Shape ID="1" Type="Group"><Cell N="PinX" V="4"/><Cell N="PinY" V="4"/><Cell N="Width" V="4"/><Cell N="Height" V="3"/><Text>Integration Account</Text>
  <Shapes><Shape ID="2"><Cell N="PinX" V="1"/><Cell N="PinY" V="1.5"/><Cell N="Width" V="1.5"/><Cell N="Height" V="0.8"/><Text>wf-receive-inspection-lot-res</Text></Shape></Shapes>
</Shape>
<Shape ID="3"><Cell N="PinX" V="9"/><Cell N="PinY" V="4"/><Cell N="Width" V="1.5"/><Cell N="Height" V="0.8"/><Text>IBM MQ</Text></Shape>
<Shape ID="4"><Cell N="BeginX" V="9"/><Cell N="EndX" V="3"/><Cell N="EndArrow" V="13"/><Cell N="LinePattern" V="2"/><Text>response</Text></Shape>
</Shapes><Connects><Connect FromSheet="4" FromCell="BeginX" ToSheet="3"/><Connect FromSheet="4" FromCell="EndX" ToSheet="2"/></Connects></PageContents>`;
    const vsdx = zipSync({
        'visio/pages/pages.xml': strToU8('<Pages xmlns:r="r"><Page ID="0" Name="Flow"><Rel r:id="rId1"/></Page></Pages>'),
        'visio/pages/_rels/pages.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Target="page1.xml"/></Relationships>'),
        'visio/pages/page1.xml': strToU8(page),
    });
    const r = readDocumentBytes('flow.vsdx', vsdx);
    assert.equal(r.kind, 'diagram');
    assert.equal(r.source, 'Visio');
    assert.match(r.text, /Integration Account/);
    assert.match(r.text, /IBM MQ[^\n]*⇢[^\n]*wf-receive-inspection-lot-res/);
    assert.match(r.text, /response/);
});

test('PowerPoint: slide text, and shapes joined by connectors read as a diagram', () => {
    const slide = `<p:sld xmlns:p="p" xmlns:a="a"><p:cSld><p:spTree>
<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>Inspection lot flow</a:t></a:r></a:p></p:txBody></p:sp>
<p:sp><p:nvSpPr><p:cNvPr id="3" name="Box 1"/></p:nvSpPr><p:spPr><a:xfrm><a:off x="100000" y="1000000"/><a:ext cx="2000000" cy="800000"/></a:xfrm><a:prstGeom prst="rect"/></p:spPr><p:txBody><a:p><a:r><a:t>SAP S/4</a:t></a:r></a:p></p:txBody></p:sp>
<p:sp><p:nvSpPr><p:cNvPr id="4" name="Box 2"/></p:nvSpPr><p:spPr><a:xfrm><a:off x="5000000" y="1000000"/><a:ext cx="2000000" cy="800000"/></a:xfrm><a:prstGeom prst="rect"/></p:spPr><p:txBody><a:p><a:r><a:t>LIMS</a:t></a:r></a:p></p:txBody></p:sp>
<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="5" name="Arrow"/><p:cNvCxnSpPr><a:stCxn id="3" idx="3"/><a:endCxn id="4" idx="1"/></p:cNvCxnSpPr></p:nvCxnSpPr><p:spPr><a:xfrm><a:off x="2100000" y="1400000"/><a:ext cx="2900000" cy="0"/></a:xfrm><a:prstGeom prst="straightConnector1"/><a:ln><a:tailEnd type="triangle"/></a:ln></p:spPr></p:cxnSp>
</p:spTree></p:cSld></p:sld>`;
    const pptx = zipSync({
        'ppt/presentation.xml': strToU8('<p:presentation xmlns:p="p" xmlns:r="r"><p:sldIdLst><p:sldId id="256" r:id="rId2"/></p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>'),
        'ppt/_rels/presentation.xml.rels': strToU8('<Relationships><Relationship Id="rId2" Target="slides/slide1.xml"/></Relationships>'),
        'ppt/slides/slide1.xml': strToU8(slide),
    });
    const r = readDocumentBytes('hld.pptx', pptx);
    assert.equal(r.kind, 'slides');
    assert.match(r.text, /## Slide 1: Inspection lot flow/);
    assert.match(r.text, /SAP S\/4 → LIMS/);
});

test('Excel: every sheet as rows (shared strings, numbers, gaps)', () => {
    const xlsx = zipSync({
        'xl/workbook.xml': strToU8('<workbook xmlns:r="r"><sheets><sheet name="Mapping" sheetId="1" r:id="rId1"/></sheets></workbook>'),
        'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
        'xl/sharedStrings.xml': strToU8('<sst><si><t>Source</t></si><si><t>Target</t></si><si><t>LotId</t></si></sst>'),
        'xl/worksheets/sheet1.xml': strToU8('<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="C2"><v>42</v></c></row></sheetData></worksheet>'),
    });
    const r = readDocumentBytes('mapping.xlsx', xlsx);
    assert.equal(r.kind, 'sheet');
    assert.match(r.text, /### Sheet: Mapping/);
    assert.match(r.text, /\| Source \| Target \|/);
    assert.match(r.text, /\| LotId \|  \| 42 \|/);
});

test('Word: pictures become markers in place, draw.io pictures and SmartArt are read, tiny logos skipped', () => {
    const doc = `<w:document xmlns:w="w" xmlns:a="a" xmlns:r="r" xmlns:dgm="d"><w:body>
<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>3 Architecture</w:t></w:r></w:p>
<w:p><w:r><w:drawing><a:graphic><a:blip r:embed="rId10"/></a:graphic></w:drawing></w:r></w:p>
<w:p><w:r><w:t>Flow detail:</w:t></w:r></w:p>
<w:p><w:r><w:drawing><a:graphic><a:blip r:embed="rId11"/></a:graphic></w:drawing></w:r></w:p>
<w:p><w:r><w:drawing><a:graphic><dgm:relIds r:dm="rId12"/></a:graphic></w:drawing></w:r></w:p>
<w:p><w:r><w:drawing><a:graphic><a:blip r:embed="rId13"/></a:graphic></w:drawing></w:r></w:p>
<w:p><w:r><w:t>End</w:t></w:r></w:p>
</w:body></w:document>`;
    const rels = `<Relationships>
<Relationship Id="rId10" Target="media/image1.png"/>
<Relationship Id="rId11" Target="media/image2.png"/>
<Relationship Id="rId12" Target="diagrams/data1.xml"/>
<Relationship Id="rId13" Target="media/logo.png"/>
<Relationship Id="rId99" Target="https://example.invalid" TargetMode="External"/>
</Relationships>`;
    const docx = zipSync({
        'word/document.xml': strToU8(doc),
        'word/_rels/document.xml.rels': strToU8(rels),
        'word/media/image1.png': pngWithText('', '', 20_000),
        'word/media/image2.png': pngWithText('mxfile', encodeURIComponent(MXFILE)),
        'word/media/logo.png': pngWithText('', '', 100),
        'word/diagrams/data1.xml': strToU8('<dgm:dataModel xmlns:dgm="d" xmlns:a="a"><a:t>Receive</a:t><a:t>Transform</a:t><a:t>Send</a:t></dgm:dataModel>'),
    });
    const r = readDocumentBytes('LLD.docx', docx);
    assert.equal(r.kind, 'word');
    assert.equal(r.images.length, 1, 'only the real screenshot needs the AI');
    const marker = `[[IMAGE:${r.images[0].id}]]`;
    assert.ok(r.text.indexOf(marker) > r.text.indexOf('3 Architecture') && r.text.indexOf(marker) < r.text.indexOf('Flow detail'), 'marker sits where the picture was');
    assert.match(r.text, /### Diagram in picture image2\.png/);
    assertLimsDiagram(r.text);
    assert.match(r.text, /SmartArt diagram, in drawing order: Receive → Transform → Send/);
    assert.match(r.notes.join(' '), /small picture/);
});

test('readDocumentFile (guidelines) keeps text-only behaviour: PDF and pictures are refused', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-in-'));
    try {
        const pdf = path.join(dir, 'x.pdf');
        fs.writeFileSync(pdf, '%PDF-1.4');
        assert.throws(() => readDocumentFile(pdf), /export it to Word/);
        const png = path.join(dir, 'x.png');
        fs.writeFileSync(png, pngWithText('', '', 10));
        assert.throws(() => readDocumentFile(png), /is a picture/);
        const drawio = path.join(dir, 'x.drawio');
        fs.writeFileSync(drawio, MXFILE);
        assert.match(readDocumentFile(drawio), /wf-get-solace-token/);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('parseDrawio ignores files without pages', () => {
    assert.equal(parseDrawio('<mxfile></mxfile>'), undefined);
});
