/**
 * Detection rules shared by every privacy layer (src/security/protect.ts): which keys name
 * sensitive values, what a value of each category looks like, checksum validators and the
 * public / fictional hosts that are never redacted. No vscode import.
 */

/** Placeholder namespace of each category. */
export type Namespace = 'PII' | 'SECRET' | 'CONFIDENTIAL';
export type Layer = 'pii' | 'secrets' | 'confidential';

export const CATEGORY_NAMESPACE: Record<string, Namespace> = {
    // Personal data (LBO-12)
    EMAIL: 'PII', PHONE: 'PII', PERSON: 'PII', DOB: 'PII', 'NATIONAL-ID': 'PII', BANK: 'PII', CARD: 'PII',
    ADDRESS: 'PII', HEALTH: 'PII', SENSITIVE: 'PII', ID: 'PII', USERNAME: 'PII', LOCATION: 'PII',
    // Credentials
    'PRIVATE-KEY': 'SECRET', PASSWORD: 'SECRET', TOKEN: 'SECRET', KEY: 'SECRET', SIGNATURE: 'SECRET',
    CONNECTION: 'SECRET', CREDENTIAL: 'SECRET',
    // Client-confidential
    HOST: 'CONFIDENTIAL', IP: 'CONFIDENTIAL', MAC: 'CONFIDENTIAL', 'AZURE-ID': 'CONFIDENTIAL',
    RESOURCE: 'CONFIDENTIAL', CLIENT: 'CONFIDENTIAL', TERM: 'CONFIDENTIAL',
    /** An unlabelled long number or random-looking code (an account / card / id number, a password, a voucher). */
    CODE: 'CONFIDENTIAL',
};

export function layerOf(cat: string): Layer {
    const ns = CATEGORY_NAMESPACE[cat === 'PERSON-LABEL' ? 'PERSON' : cat === 'CLIENT-LABEL' ? 'CLIENT' : cat] ?? 'PII';
    return ns === 'PII' ? 'pii' : ns === 'SECRET' ? 'secrets' : 'confidential';
}

// ── Keys ─────────────────────────────────────────────────────────────────────

export interface KeyRule { cat: string; /** Only when the value looks like a secret (high-entropy token). */ weak?: boolean }

/**
 * Normalises a key / label: drops a parenthetical, an XML namespace prefix and a dotted / slashed
 * field path ("Customer.Email" → "email"), then separators and case.
 */
export function normKey(key: string): string {
    let k = key.replace(/\([^)]*\)?/g, m => (m.endsWith(')') ? ' ' : m)).replace(/(?<![*_`'"])[*_`'"]+$|^[*_`'"]+/g, '').trim();
    const path = k.split(/[./\\]/).filter(Boolean);
    if (path.length > 1 && path.every(p => /^[A-Za-z_$@][\w$@-]*$/.test(p))) { k = path[path.length - 1]; }
    return k.replace(/^.*:/, '').replace(/[\s_\-.#/\\'"`*:]/g, '').toLowerCase();
}

const ends = (k: string, list: string[]) => list.some(s => k === s || k.endsWith(s));

const STRONG_SECRET_SUFFIX: Array<[string[], string]> = [
    [['password', 'passwd', 'passphrase', 'passcode', 'pwd', 'kennwort', 'passwort', 'contrasena', 'motdepasse', 'senha'], 'PASSWORD'],
    [['connectionstring', 'connstring', 'connstr', 'odbcconnection', 'jdbcurl'], 'CONNECTION'],
    [['privatekey', 'pfx', 'p12', 'sshkey', 'pgpkey', 'gpgkey', 'deploykey', 'keystore', 'pfxbase64', 'certificatepassword'], 'PRIVATE-KEY'],
    [['apikey', 'apisecret', 'accesskey', 'accountkey', 'sharedaccesskey', 'secretkey', 'subscriptionkey', 'functionkey', 'functionskey',
        'hostkey', 'masterkey', 'signingkey', 'encryptionkey', 'storagekey', 'instrumentationkey', 'licensekey', 'xapikey', 'ocpapimsubscriptionkey'], 'KEY'],
    [['accesstoken', 'refreshtoken', 'idtoken', 'authtoken', 'bearertoken', 'apitoken', 'sessiontoken', 'csrftoken', 'xsrftoken', 'sastoken',
        'personalaccesstoken', 'token', 'authorization', 'proxyauthorization', 'cookie', 'setcookie', 'sessionid', 'sessioncookie'], 'TOKEN'],
    [['secret', 'clientsecret', 'appsecret', 'consumersecret', 'sharedsecret', 'webhooksecret', 'signingsecret', 'secretvalue',
        'credential', 'credentials', 'creds', 'recoverycode', 'backupcode'], 'CREDENTIAL'],
];
const STRONG_SECRET_EXACT: Record<string, string> = {
    pin: 'PASSWORD', pincode: 'PASSWORD', otp: 'PASSWORD', totp: 'PASSWORD', mfacode: 'PASSWORD', pat: 'TOKEN',
    sig: 'SIGNATURE', signature: 'SIGNATURE', sharedaccesssignature: 'SIGNATURE', sas: 'SIGNATURE', hmac: 'SIGNATURE', dsn: 'CONNECTION',
};
const WEAK_SECRET_EXACT = new Set(['key', 'keys', 'primarykey', 'secondarykey', 'clientkey', 'appkey', 'consumerkey', 'keyvaultsecret',
    'kvsecret', 'code', 'auth', 'hash', 'salt', 'nonce']);
/** Keys that look sensitive but name metadata, not the value. */
const NOT_SENSITIVE_KEY = /^(?:max|min|total|input|output|num|count|prompt|completion|cache)tokens?$|(?:name|names|uri|url|urls|id|ids|ref|reference|type|types|policy|expiry|expiration|version|length|size|rotation|header|headername|field|fieldname|column|setting|settingname|label|hint|format|location|path|endpoint|provider|source|store|vault|count)$/;

const PERSON_LABELS = new Set(['author', 'authors', 'owner', 'owners', 'businessowner', 'technicalowner', 'dataowner', 'productowner', 'serviceowner',
    'systemowner', 'processowner', 'preparedby', 'reviewedby', 'approvedby', 'approver', 'approvers', 'reviewer', 'reviewers', 'contact', 'contacts',
    'contactperson', 'changedby', 'modifiedby', 'updatedby', 'createdby', 'requestedby', 'requester', 'requestor', 'assignee', 'assignedto',
    'responsible', 'accountable', 'consulted', 'informed', 'sme', 'stakeholder', 'stakeholders', 'architect', 'solutionarchitect', 'developer',
    'developers', 'lead', 'techlead', 'teamlead', 'projectmanager', 'pm', 'manager', 'linemanager', 'supervisor', 'accountmanager', 'customercontact',
    'technicalcontact', 'businesscontact', 'escalationcontact', 'primarycontact', 'secondarycontact', 'onbehalfof', 'sponsor', 'businesssponsor',
    'executivesponsor', 'signedby', 'signedoffby', 'authorisedby', 'authorizedby', 'verifiedby', 'testedby', 'deployedby', 'raisedby', 'reportedby',
    'writtenby', 'authoredby', 'ownedby', 'managedby', 'maintainedby', 'attendees', 'participants', 'distribution', 'cc', 'attn', 'attention',
    'analyst', 'businessanalyst', 'tester', 'productmanager', 'deliverymanager', 'scrummaster', 'engineer', 'consultant', 'representative',
    'documentedby', 'compiledby', 'draftedby', 'editedby', 'contributor', 'contributors', 'teammembers', 'members', 'deliveryteam', 'deliverylead',
    'technicalarchitect', 'integrationarchitect', 'enterprisearchitect', 'dataarchitect', 'leadarchitect', 'leaddeveloper', 'solutionowner',
    'productlead', 'businessprocessowner', 'itowner', 'appowner', 'applicationowner', 'servicemanager', 'releasemanager', 'changemanager',
    'programmanager', 'programmemanager', 'documentowner', 'signoff', 'signoffs', 'approvals', 'reviewersandapprovers',
    // Other languages (German, French, Spanish, Portuguese, Chinese, Japanese, Korean).
    'autor', 'verantwortlich', 'verantwortlicher', 'ansprechpartner', 'erstelltvon', 'genehmigtvon', 'geprüftvon', 'auteur', 'responsable',
    'approuvépar', 'approuvepar', 'rédigépar', 'redigepar', 'contacto', 'aprobadopor', 'elaboradopor', 'revisadopor', 'responsável',
    'responsavel', 'aprovadopor', '负责人', '联系人', '作者', '审批人', '审核人', '批准人', '对接人', '经办人', '担当者', '担当', '作成者',
    '承認者', '담당자', '작성자', '승인자', '검토자']);
const PERSON_NAME_KEYS = new Set(['firstname', 'lastname', 'fullname', 'givenname', 'familyname', 'middlename', 'surname', 'forename', 'maidenname',
    'preferredname', 'employeename', 'customername', 'contactname', 'personname', 'recipientname', 'sendername', 'holdername',
    'cardholdername', 'accountholdername', 'accountholder', 'beneficiaryname', 'payeename', 'payername', 'patientname', 'studentname',
    'membername', 'username_full', 'nameofperson', 'vorname', 'nachname', 'nombre', 'apellido', 'prenom', 'nom']);
const CLIENT_LABELS = new Set(['client', 'clientname', 'preparedfor', 'forclient', 'clientorganisation', 'clientorganization', 'customer', 'company', 'companyname', 'organisation', 'organization', 'organisationname',
    'organizationname', 'orgname', 'employer', 'legalentity', 'legalentityname', 'legalname', 'businessname', 'tradingname', 'enduser', 'endcustomer']);

const PII_EXACT: Array<[RegExp, string]> = [
    [/^(?:e?mail|emails|emailaddress|emailaddr|emailid|mailaddress|contactemail|personalemail|workemail|privateemail|notificationemail|alertemail|supportemail|replyto|from|to|bcc)$/, 'EMAIL'],
    [/^(?:phone|phones|phonenumber|phoneno|telephone|telephonenumber|tel|telno|mobile|mobilenumber|mobileno|mobilephone|cell|cellphone|cellnumber|contactphone|homephone|workphone|businessphone|fax|faxnumber|whatsapp|msisdn)$/, 'PHONE'],
    [/^(?:dob|dateofbirth|birthdate|birthday|bday|geburtsdatum|fechadenacimiento|datedenaissance)$/, 'DOB'],
    [/^(?:ssn|socialsecuritynumber|socialsecurity|socialsecurityno|nationalid|nationalidentifier|nationalidnumber|nationalidentitynumber|nino|nationalinsurancenumber|nationalinsurance|passport|passportnumber|passportno|taxid|tin|taxnumber|taxidentificationnumber|personnummer|bsn|aadhaar|aadhar|aadhaarnumber|pan|pannumber|sin|cpf|nric|curp|rfc|dni|nie|nif|pesel|hkid|mynumber|pancard|pancardnumber|pancardno|aadhaarcard|aadharcard|aadhaarno|aadharno|aadhaarid|voteridcard|electioncard|epicnumber|rationcard|uan|uannumber|governmentid|govtid|idproof|identityproof|codicefiscale|steuerid|steueridentifikationsnummer|idnumber|identitynumber|identitycard|idcard|idcardnumber|nhsnumber|nhsno|healthcardnumber|medicarenumber|voterid|residencepermit|residencepermitnumber|visanumber|alienregistrationnumber|ssnlast4|ssn4|driverslicense|driverslicence|drivinglicence|drivinglicense|driverslicensenumber|licencenumber|licensenumber|licenceno|licenseno)$/, 'NATIONAL-ID'],
    [/^(?:iban|bankaccount|bankaccountnumber|bankaccountno|accountnumber|accountno|acctno|acctnumber|accountnr|kontonummer|sortcode|routingnumber|routing|abanumber|aba|abartn|swift|swiftcode|swiftbic|bic|biccode|ifsc|ifsccode|bsb|blz|bankcode|clabe)$/, 'BANK'],
    [/^(?:card|cardnumber|cardno|creditcard|creditcardnumber|debitcard|debitcardnumber|primaryaccountnumber|cvv|cvc|cvv2|cvc2|cid|securitycode|cardsecuritycode|cardverificationvalue|cardverificationcode|expiry|expirydate|expirationdate|cardexpiry|cardexpirydate|exp|expdate)$/, 'CARD'],
    [/^(?:addressline\d?|address\d?|street|streetaddress|streetname|streetline\d?|homeaddress|postaladdress|residentialaddress|billingaddress|shippingaddress|mailingaddress|deliveryaddress|permanentaddress|housenumber|houseno|apartment|aptno|flatno|postcode|postalcode|zip|zipcode|plz|anschrift|direccion|adresse)$/, 'ADDRESS'],
    [/^(?:diagnosis|diagnoses|medicalcondition|healthcondition|medication|medications|allergy|allergies|bloodtype|bloodgroup|disability|disabilities|medicalhistory|prescription|prescriptions|mrn|medicalrecordnumber|patientid|patientnumber|healthinsurancenumber|insurancenumber|insuranceid|healthplanid|icd10|icdcode)$/, 'HEALTH'],
    [/^(?:salary|salaries|compensation|wage|wages|income|annualincome|grosspay|netpay|bonus|payrate|hourlyrate|religion|ethnicity|ethnicorigin|race|sexualorientation|maritalstatus|nationality|citizenship|politicalaffiliation|politicalopinion|tradeunion|unionmembership|criminalrecord|convictions|biometric|biometrics|fingerprint|faceid|gender|sex|creditscore)$/, 'SENSITIVE'],
    [/^(?:employeeid|employeenumber|employeeno|empid|empno|staffid|staffnumber|staffno|personnelnumber|personnelno|payrollnumber|payrollid|workerid|customerid|customernumber|customerno|custid|custno|clientnumber|clientno|memberid|membernumber|memberno|membershipnumber|membershipid|loyaltynumber|loyaltyid|loyaltycardnumber|studentid|studentnumber|policynumber|policyno|vehicleregistration|registrationplate|numberplate|licenseplate|licenceplate|personid|personalid|userid)$/, 'ID'],
    [/^(?:username|usernames|user|login|loginid|loginname|logonname|upn|userprincipalname|samaccountname|sftpuser|sftpusername|ftpuser|ftpusername|dbuser|dbusername|serviceaccount|svcaccount|uid|benutzername|usuario)$/, 'USERNAME'],
    [/^(?:latitude|longitude|lat|lng|lon|long|geo|geolocation|coordinates|gps|gpscoordinates|location_coords)$/, 'LOCATION'],
];
const CONFIDENTIAL_EXACT: Array<[RegExp, string]> = [
    [/^(?:host|hostname|hostaddress|server|servername|serveraddress|serverhost|sftphost|sftpserver|sftphostname|ftphost|ftpserver|smtphost|smtpserver|mailserver|mailhost|dbhost|dbserver|sqlserver|databaseserver|datasource|fqdn|hostfqdn|domainname|nameserver|proxyhost|proxyserver|gatewayhost|onpremhost|sapserver|saphost|apphost)$/, 'HOST'],
    [/^(?:ip|ipaddress|ipaddresses|ipv4|ipv6|ipaddr|sourceip|clientip|publicip|privateip|outboundip|outboundips|inboundip|staticip|whitelistip|whitelistips|allowlistip|allowedips|iprange|ipranges|cidr|subnet|subnetprefix|addressprefix|addressspace)$/, 'IP'],
    [/^(?:mac|macaddress|macaddr)$/, 'MAC'],
    [/^(?:tenant|tenantid|directoryid|directorytenantid|aadtenantid|subscriptionid|azuresubscriptionid|clientid|applicationid|appid|appregistrationid|objectid|principalid|serviceprincipalid|spnid|managedidentityid|managedidentityclientid|msiclientid|userassignedidentityid|workspaceid|loganalyticsworkspaceid|appinsightsid)$/, 'AZURE-ID'],
    [/^(?:resourcegroup|resourcegroupname|rg|rgname|azuresubscriptionname|tenantname|tenantdomain|accountname|storageaccount|storageaccountname|servicebusnamespace|eventhubnamespace|keyvault|kvname|apimname|apiminstance|logicappname|functionappname|webappname|sqlservername|cosmosaccount|cosmosaccountname|acrname|aksname|vnet|vnetname|subnetname)$/, 'RESOURCE'],
];

/** The category of the value a key / label names, or undefined when it is not sensitive. */
export function keyRule(rawKey: string): KeyRule | undefined {
    const k = normKey(rawKey);
    if (!k || k.length > 48) { return undefined; }
    if (PERSON_LABELS.has(k)) { return { cat: 'PERSON-LABEL' }; }
    if (PERSON_NAME_KEYS.has(k)) { return { cat: 'PERSON' }; }
    if (CLIENT_LABELS.has(k)) { return { cat: 'CLIENT-LABEL' }; }
    for (const [rx, cat] of PII_EXACT) { if (rx.test(k)) { return { cat }; } }
    for (const [rx, cat] of CONFIDENTIAL_EXACT) { if (rx.test(k)) { return { cat }; } }
    if (STRONG_SECRET_EXACT[k]) { return { cat: STRONG_SECRET_EXACT[k] }; }
    if (NOT_SENSITIVE_KEY.test(k)) { return WEAK_SECRET_EXACT.has(k) ? { cat: 'KEY', weak: true } : undefined; }
    for (const [list, cat] of STRONG_SECRET_SUFFIX) { if (ends(k, list)) { return { cat }; } }
    if (WEAK_SECRET_EXACT.has(k) || /(?:key|keys)$/.test(k)) { return { cat: 'KEY', weak: true }; }
    if (/(?:email|emailaddress)$/.test(k)) { return { cat: 'EMAIL' }; }
    if (/(?:phone|phonenumber|mobile|mobilenumber|faxnumber)$/.test(k)) { return { cat: 'PHONE' }; }
    if (/(?:address|addressline\d?)$/.test(k) && !/(?:ip|mac|email|web|server|host|ipv4|ipv6)address$/.test(k)) { return { cat: 'ADDRESS' }; }
    return undefined;
}

// ── Values ───────────────────────────────────────────────────────────────────

/** Values that are not data: placeholders, expressions, references, booleans, n/a. */
export const NOT_VALUE = /^\s*(?:<[^>]*>|\{\{.*\}\}|@\{.*|@\(.*|@@.*|@[A-Za-z][\w.]*\(.*|\$\{.*|\$\(.*|%[A-Za-z_]+%|\[(?:(?!\]\().)*\]\(.*\)|null|nil|undefined|true|false|none|n\/?a|tbd|tbc|todo|tba|yes|no|-+|\*+|_+|\.+|…|x+|•+|#+|\?+|[←→↑↓⟵⟶⇐⇒"〃]+|same|ditto|idem|as left|as above)?\s*$/i;
/** Schema words — a data type, a cardinality or an already-masked marker, never a value. */
export const TYPE_WORD = /^(?:string|str|text|int|integer|int32|int64|long|short|number|numeric|decimal|double|float|bool|boolean|date|datetime|date-?time|time|timestamp|object|array|list|map|guid|uuid|securestring|secureobject|binary|byte|bytes|base64|json|xml|csv|char|varchar|nvarchar|n?varchar\(\s*(?:\d+|max)\s*\)|char\(\d+\)|decimal\(\d+\s*,\s*\d+\)|required|optional|mandatory|conditional|y|n|m|o|c|✓|✔|✗|empty|blank|masked|redacted|hidden|encrypted|hashed|tokenised|tokenized|confidential|sensitive|pii|secret|password|key vault|keyvault|key vault reference|see below|see above|as above|various|multiple|any|all|default|same|unchanged|n\.a\.)$/i;
/** A field reference ("Customer.Email", "$.customer.email", "/Order/Customer/Email"), not a value. */
export const FIELD_REF = /^(?:[$@]?\.?[A-Za-z_][\w-]*(?:(?:\.|\/|::)[A-Za-z_][\w-]*|\[\d+\]|\['[^']+'\])+|\/[A-Za-z_][\w-]*(?:\/[A-Za-z_@][\w-]*)+)$/;
/** A secret value described rather than given ("stored in Key Vault"). */
export const SECRET_REFERENCE = /key ?vault|keyvault|managed identity|app ?setting|stored in|retrieved from|kept in|from the vault|\bkv\b|secret ?store|reference|rotated|provided (?:by|separately|later)|to be (?:provided|shared|supplied)|shared separately|out of band/i;

export function shannon(s: string): number {
    const freq = new Map<string, number>();
    for (const ch of s) { freq.set(ch, (freq.get(ch) ?? 0) + 1); }
    let h = 0;
    for (const n of freq.values()) { const p = n / s.length; h -= p * Math.log2(p); }
    return h;
}

/** A single word made of several dictionary-like parts (an identifier, not a token). */
function isIdentifierLike(s: string): boolean {
    const parts = s.split(/[_\-/.:]+|(?<=[a-z])(?=[A-Z])|(?<=\d)(?=[A-Za-z])|(?<=[A-Za-z])(?=\d)/).filter(Boolean);
    const words = parts.filter(p => /^[A-Za-z]{3,}$/.test(p));
    return words.length >= 3 && words.join('').length >= s.replace(/[_\-/.:\d]/g, '').length * 0.75;
}

/** A credential-looking token: no spaces, long enough, mixed character classes or high entropy. */
export function looksLikeSecret(v: string): boolean {
    const t = v.trim().replace(/^[\s"'`“‘]+|(?<![\s"'`”’.,;:])[\s"'`”’.,;:]+$/g, '');
    if (t.length < 8 || /\s/.test(t) || NOT_VALUE.test(t) || TYPE_WORD.test(t) || FIELD_REF.test(t)) { return false; }
    if (/^\[(?:PII|SECRET|CONFIDENTIAL|HIDDEN):/.test(t)) { return false; }
    // Expressions, templates and code ("@(…)", "$var", "%VAR%", "f(x)", "<Idp>-Secret", "List[string]::new()").
    if (/^(?:@|\$[A-Za-z_{(]|%[A-Za-z_]+%)/.test(t) || /[()[\]{}<>]|::/.test(t)) { return false; }
    if (/^[a-z]+(?:[A-Z][a-z]+)*$/.test(t) || /^[A-Za-z]+$/.test(t) && t.length < 20) { return false; }
    const digit = /\d/.test(t), lower = /[a-z]/.test(t), upper = /[A-Z]/.test(t), sym = /[^A-Za-z0-9]/.test(t);
    if (isIdentifierLike(t) && !/[+=]/.test(t)) { return false; }
    const classes = [digit, lower, upper, sym].filter(Boolean).length;
    if (classes >= 3) { return true; }
    if (classes >= 2 && (digit || sym) && t.length >= 10) { return true; }
    return t.length >= 16 && shannon(t) >= 3.5;
}

/** Shape check: does `v` plausibly hold a value of `cat`? Protects mapping specs and prose. */
export function shapeOk(cat: string, v: string): boolean {
    const digits = v.replace(/\D/g, '').length;
    switch (cat) {
        case 'EMAIL': return /@|\[at\]|\(at\)/i.test(v);
        case 'PHONE': return digits >= 6 && digits <= 20 && !/[a-wyz]{4,}/i.test(v.replace(/\b(?:ext|extension|tel|mobile|office|home|work|fax)\b/gi, ''));
        case 'DOB': return /\d/.test(v) || /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i.test(v);
        case 'NATIONAL-ID': return /\d/.test(v) && v.length <= 40;
        // A card number, CVV or expiry is digits with separators or masks: "string(16)" or "16 digits" describe the format.
        case 'CARD': return /^[\d\s.*#xX/-]+$/.test(v.trim()) && digits >= 3 && v.length <= 40;
        case 'BANK': return (/\d/.test(v) || /^[A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?$/.test(v.trim())) && v.length <= 60;
        case 'ID': return /\d/.test(v) ? v.length <= 60 : !/\s/.test(v.trim()) && v.length <= 40;
        case 'USERNAME': return !/\s/.test(v.trim()) && v.length <= 80;
        case 'LOCATION': return /\d/.test(v);
        case 'HOST': return /^(?:tcp:)?[A-Za-z0-9](?:[A-Za-z0-9-]{0,62})(?:\.[A-Za-z0-9-]{1,63})*(?:[:,]\d{1,5})?(?:\\[A-Za-z0-9_$-]+)?$/.test(v.trim()) && /[.\-\d\\]/.test(v);
        case 'IP': return /\d|:/.test(v) && /^[0-9a-fA-F:.,/\s-]+$/.test(v);
        case 'MAC': return /^[0-9A-Fa-f]{2}(?:[:-][0-9A-Fa-f]{2}){5}$/.test(v.trim()) || /^[0-9A-Fa-f]{4}\.[0-9A-Fa-f]{4}\.[0-9A-Fa-f]{4}$/.test(v.trim());
        case 'RESOURCE': return /^[A-Za-z0-9][A-Za-z0-9._()-]{1,89}$/.test(v.trim()) && (/[-_\d.]/.test(v) || /^[a-z0-9]+$/.test(v.trim()));
        case 'PRIVATE-KEY': return v.trim().length >= 40 || /BEGIN|PRIVATE KEY|PuTTY/.test(v);
        default: return true;
    }
}

// ── Checksums ────────────────────────────────────────────────────────────────

export function luhn(d: string): boolean {
    let sum = 0, alt = false;
    for (let i = d.length - 1; i >= 0; i--) {
        let n = Number(d[i]);
        if (alt) { n *= 2; if (n > 9) { n -= 9; } }
        sum += n; alt = !alt;
    }
    return sum % 10 === 0;
}

export function ibanValid(s: string): boolean {
    const v = s.replace(/\s/g, '').toUpperCase();
    if (v.length < 15 || v.length > 34) { return false; }
    const r = v.slice(4) + v.slice(0, 4);
    let mod = 0;
    for (const ch of r) {
        const digits = /[A-Z]/.test(ch) ? String(ch.charCodeAt(0) - 55) : ch;
        for (const d of digits) { mod = (mod * 10 + Number(d)) % 97; }
    }
    return mod === 1;
}

const VD = [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6], [3, 4, 0, 1, 2, 8, 9, 5, 6, 7], [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
    [5, 9, 8, 7, 6, 0, 4, 3, 2, 1], [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3], [8, 7, 6, 5, 9, 3, 2, 1, 0, 4], [9, 8, 7, 6, 5, 4, 3, 2, 1, 0]];
const VP = [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2], [8, 9, 1, 6, 0, 4, 3, 5, 2, 7], [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
    [4, 2, 8, 6, 5, 7, 3, 9, 0, 1], [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8]];
/** Verhoeff check digit (India Aadhaar). */
export function verhoeff(d: string): boolean {
    let c = 0;
    const digits = d.split('').reverse().map(Number);
    for (let i = 0; i < digits.length; i++) { c = VD[c][VP[i % 8][digits[i]]]; }
    return c === 0;
}

/** NHS number (England / Wales) modulus-11 check. */
export function nhsValid(d: string): boolean {
    if (d.length !== 10) { return false; }
    let sum = 0;
    for (let i = 0; i < 9; i++) { sum += Number(d[i]) * (10 - i); }
    const check = 11 - (sum % 11);
    return (check === 11 ? 0 : check) === Number(d[9]) && check !== 10;
}

/** Brazil CPF check digits. */
export function cpfValid(d: string): boolean {
    if (d.length !== 11 || /^(\d)\1+$/.test(d)) { return false; }
    const calc = (n: number) => {
        let s = 0;
        for (let i = 0; i < n; i++) { s += Number(d[i]) * (n + 1 - i); }
        const r = (s * 10) % 11;
        return r === 10 ? 0 : r;
    };
    return calc(9) === Number(d[9]) && calc(10) === Number(d[10]);
}

// ── People and organisations ─────────────────────────────────────────────────

export const NAME_RX = /^(?:\p{Lu}\.\s?)*\p{Lu}[\p{L}'’-]+(?:\s+(?:\p{Lu}\.|(?:van|von|de|der|den|da|di|du|le|la|del|della|bin|binti|al|el|ibn|dos|das|do|ten|ter|zu)\b|\p{Lu}[\p{L}'’-]+)){1,4}$/u;
export const NOT_A_PERSON = /\b(?:team|teams|group|groups|department|dept|support|service|services|desk|helpdesk|servicedesk|office|board|committee|system|systems|platform|integration|integrations|admin|administrator|administrators|operations|ops|devops|owner|owners|tbd|tbc|finance|legal|hr|it|procurement|sales|marketing|security|compliance|governance|architecture|engineering|management|pmo|cab|squad|tribe|chapter|guild|unit|division|council|authority|centre|center|function|practice|capability|vendor|partner|customer|client|user|users|business|technical|pending|unassigned|vacant|unknown|various|everyone|all|none|self|bot|automation|account|mailbox|shared|distribution|list|noreply|role|roles|lead|leads|manager|managers|architect|architects|analyst|developer|developers|engineer|engineers|approver|approvers|reviewer|reviewers|owner\(s\)|stakeholders|sme|product|project|programme|program|solution|solutions|enterprise|application|applications|infrastructure|network|cloud|data|digital|global|regional|local|central|head|director|officer|ceo|cto|cio|cfo|ciso|vp)\b/i;
/** Product / technology words: a value made of these is never a person or a client name. */
const TECH = new Set(('sap ecc s4 s/4hana hana erp crm api apis edi sftp ftp ftps http https rest soap odata json xml csv azure aws gcp logic apps app service bus blob '
    + 'storage queue queues topic topics function functions event grid hub hubs data factory sql server cosmos db key vault apim gateway salesforce dynamics d365 '
    + 'oracle workday servicenow sharepoint teams outlook office microsoft google ibm solace kafka mulesoft boomi biztalk snowflake databricks power automate bi '
    + 'portal the a an of to from for and or prod production dev development test qa uat stage staging dr sandbox github gitlab jira confluence slack zendesk '
    + 'hubspot okta splunk datadog adobe shopify magento stripe twilio sendgrid docusign coupa ariba concur netsuite xero quickbooks sage infor epicor ifs '
    + 'mq ibmmq rabbitmq activemq tibco webmethods informatica talend fivetran kubernetes docker linux windows unix entra ad aad graph excel word pdf '
    + 'payroll billing invoicing invoice invoices ledger warehouse wms tms pos mdm scheduler batch job jobs middleware adapter connector connectors interface '
    + 'inbound outbound feed extract export import sync journal entry entries order orders payment payments shipment shipments catalog catalogue product '
    + 'products customer customers supplier suppliers vendor vendors master records record file files folder report reports dashboard analytics '
    + 'notification notifications alert alerts email mailbox webhook trigger workflow workflows schema mapping transform transformation message messages').split(' '));
/**
 * Common given names (lower case) across the regions this builder is used in: "<Given> <Surname>" in prose is
 * a person even without a label. Names that are also everyday words (Will, Mark, Grace, May…), places (Jordan,
 * Victoria, Austin, Sydney…) or technology (Julia) are left out on purpose.
 */
const GIVEN_NAMES = new Set(`james john robert michael william david richard joseph thomas charles christopher daniel matthew anthony donald steven stephen paul andrew
joshua kenneth kevin brian timothy ronald edward jason jeffrey ryan jacob gary nicholas eric jonathan larry justin scott brandon benjamin
samuel gregory alexander patrick raymond dennis jerry tyler aaron henry douglas peter adam nathan zachary walter kyle harold carl jeremy
keith roger gerald ethan arthur terry christian sean lawrence noah jesse bryan billy albert dylan bruce willie gabriel alan juan logan
wayne ralph eugene randy vincent russell louis philip bobby johnny bradley oliver harry charlie freddie alfie archie oscar theo lucas
mason liam elijah aiden jackson sebastian owen luke isaac caleb mary patricia jennifer linda elizabeth barbara susan jessica sarah
karen lisa nancy betty margaret sandra ashley kimberly emily donna michelle carol amanda dorothy melissa deborah stephanie rebecca
sharon laura cynthia kathleen amy angela shirley anna brenda pamela emma nicole helen samantha katherine christine debra rachel
carolyn janet catherine maria heather diane olivia julie joyce kelly christina lauren joan evelyn judith megan andrea cheryl hannah
jacqueline martha gloria teresa sara frances kathryn janice jean abigail alice judy sophia denise doris marilyn danielle beverly
isabella theresa diana natalie brittany marie kayla alexis lori sophie chloe mia ava isla ella poppy freya jane lucy ellie amelia
harper evie scarlett zoe aarav vivaan aditya vihaan arjun reyansh ayaan krishna ishaan shaurya atharv rahul rohit amit ankit sumit
vikram vikas vivek rajesh ramesh suresh mahesh dinesh ganesh naresh mukesh rakesh sanjay ajay vijay manoj anil sunil kapil nikhil
sachin saurabh gaurav pankaj deepak prakash pradeep sandeep kuldeep navdeep harpreet gurpreet manpreet jaspreet amandeep arvind
ashok anand abhishek akash alok aman ankur anurag arun ashish avinash deepika divya kavya ananya aditi pooja priya priyanka neha
sneha swati shweta shruti nisha anjali anita sunita kavita meena rekha seema geeta sita radha lakshmi saraswati parvati kiran asha
usha ritu payal komal kajal sonal pallavi rupali madhuri sushma rajni ravi rajiv sanjeev sameer salman imran irfan farhan arif asif
aamir aisha ayesha fatima zainab yasmin subhash sourav saurav souvik debashis debasish arnab anirban abhijit indranil partha
prasenjit tanmay tanushree sayan sayantan subhajit sudip sudipta arijit rupam rituparna moumita sanchita sreya shreya srinivas
venkat venkatesh srikanth sridhar balaji karthik karthick vignesh senthil murali gopal krishnan raghav raghu harish girish satish
naveen praveen pavan lakshman bharat chetan darshan hemant jatin lalit mohit naman pranav rohan sahil tarun varun yogesh jose
luis carlos jorge miguel pedro manuel francisco antonio javier fernando ricardo alejandro diego sergio rafael andres pablo eduardo
roberto alberto raul enrique mario hector ruben adriana alejandra beatriz camila carmen catalina claudia daniela elena gabriela
isabel juana lucia luisa marcela mariana marta monica natalia paula rosa valentina veronica ximena joao tiago rodrigo thiago
gustavo leonardo matheus vinicius felipe fernanda juliana leticia larissa bianca lukas leon finn jonas elias maximilian niklas
tobias florian stefan andreas markus klaus jurgen jürgen dieter wolfgang helmut uwe sven lars nils erik henrik magnus anders johan
bjorn björn olaf karin ingrid astrid sigrid annika anja birgit petra sabine ursula monika katrin lena johanna pieter jeroen daan
sander thijs joost maarten wouter femke sanne anouk lotte pierre jacques michel philippe alain nicolas francois françois laurent
olivier christophe sebastien sébastien julien guillaume antoine mathieu thierry bernard didier yves remi rémi isabelle nathalie
sylvie valerie valérie sandrine celine céline aurelie aurélie camille manon giuseppe giovanni francesco alessandro marco matteo
lorenzo luca davide simone federico riccardo stefano paolo massimo giulia chiara francesca martina alessia elisa silvia federica
mohammed muhammad mohamed ahmed ahmad omar umar hassan hussein hussain ibrahim youssef yusuf khalid abdullah tariq faisal karim
hamza bilal mustafa mehmet ahmet emre burak zeynep fatma ayse ayşe leila layla mariam maryam reza hossein mehdi parisa shirin
kwame kofi chinedu chukwuemeka oluwaseun olumide tunde adebayo ngozi chiamaka thandiwe sipho themba thabo lerato nomvula ayodele
babajide emeka ifeoma obinna xiaoming jianguo haruto hiroshi takashi kenji satoshi daisuke naoki kenta yuto akira yuki sakura minjun
jiwoo seoyeon jisoo jihoon minseo`.split(/\s+/).filter(Boolean));
export function isGivenName(w: string): boolean { return GIVEN_NAMES.has(w.toLowerCase()); }

/** Role words: "Jane Doe (Product Owner)", "Priya Sharma — Integration Lead". */
export const ROLE_PHRASE = /^(?:[\p{L}&/-]+\s+){0,3}(?:owner|lead|manager|architect|developer|engineer|analyst|sponsor|approver|reviewer|sme|contact|consultant|tester|director|head|officer|administrator|admin|pm|po|ba|qa|specialist|coordinator|contractor|stakeholder|scrum master|product owner|vp|cto|cio|ceo|cfo|ciso|author|requester|requestor|assignee|member)s?$/iu;

/** Lowercase words that make a phrase prose, not a name ("to be confirmed"). */
const FILLER = new Set('to be the a an of and or is are was will with by for see per as in on at not yet decided confirmed defined known available assigned required pending later same above below this that'.split(' '));
const LEGAL_SUFFIX = /^(?:plc|ltd|limited|gmbh|inc|inc\.|llc|llp|bv|b\.v\.|ag|sa|s\.a\.|nv|srl|spa|s\.p\.a\.|oy|ab|as|a\/s|pty|co|co\.|corp|corp\.|corporation|company|group|holding|holdings|kg|kgaa|se|sarl|sas|bhd|pte|pvt|private|public|&|and|of|the|de|la|van|der)$/i;
const HONORIFIC = /^(?:mr|mrs|ms|miss|mx|dr|prof|sir|dame|herr|frau|mme|mlle|m|sr|sra|srta|shri|smt|sri|eng|ing|mag|dipl)\.?\s+/i;

/** A bare "Name:" line also names workflows, queues and interfaces, so its value is a person only without these words. */
export const NAME_LABEL_TECH = /\b(?:request|response|message|queue|topic|event|order|invoice|lot|workflow|flow|process|interface|api|app|application|connector|adapter|file|batch|job|schema|map|mapping|table|field|endpoint|trigger|action|report|record|master|data|sync|notification|alert|error|status|type|logic|function|storage|blob|database|server|gateway|bus|hub|feed|export|import|inbound|outbound|transfer|transform|update|create|delete|lookup|test)\b/i;

export function stripHonorific(s: string): string { return s.replace(HONORIFIC, ''); }

/** A lowercase word that makes a phrase prose ("to", "the", "pending"…). */
export function isFillerWord(w: string): boolean { return FILLER.has(w.toLowerCase()); }

export function hasTechWord(s: string): boolean {
    return s.toLowerCase().split(/[\s/&,-]+/).some(w => TECH.has(w));
}

/** Is `v` (a label value) a person name? Title-case, lowercase, single given name or non-Latin script. */
export function isPersonName(v: string): boolean {
    const t = stripHonorific(v.trim()).trim();
    if (!t || t.length > 60 || /\d|@|https?:|[<>{}[\]=]/.test(t) || NOT_A_PERSON.test(t) || hasTechWord(t)) { return false; }
    if (NAME_RX.test(t)) { return true; }
    if (/^\p{Lu}\p{Ll}[\p{Ll}'’-]{1,29}$/u.test(t)) { return true; }
    if (/^\p{Ll}[\p{Ll}'’-]{1,29}(?:\s+\p{Ll}[\p{Ll}'’-]{1,29}){1,3}$/u.test(t) && !t.split(/\s+/).some(w => FILLER.has(w))) { return true; }
    if (!/\p{Script=Latin}/u.test(t) && /^[\p{L}\p{M}][\p{L}\p{M}\s·・'’.-]{0,39}$/u.test(t)) { return true; }
    return false;
}

/** Is `v` an organisation name (a proper noun phrase that is not a product)? */
export function isOrgName(v: string): boolean {
    const t = v.trim();
    if (!t || t.length > 80 || /@|https?:|[<>{}[\]=]/.test(t) || NOT_VALUE.test(t) || TYPE_WORD.test(t)) { return false; }
    const words = t.split(/\s+/);
    if (words.length > 6) { return false; }
    if (words.every(w => TECH.has(w.toLowerCase()) || LEGAL_SUFFIX.test(w))) { return false; }
    return words.every((w, i) => /^[\p{Lu}\p{N}&]/u.test(w) || (i > 0 && LEGAL_SUFFIX.test(w))) || !/\p{Script=Latin}/u.test(t);
}

// ── Hosts ────────────────────────────────────────────────────────────────────

/** Documentation / test domains (RFC 2606, Microsoft sample names) — never real data. */
export const FICTIONAL_DOMAIN = /(?:^|\.)(?:example\.(?:com|org|net)|contoso\.com|fabrikam\.com|northwindtraders\.com|adventure-works\.com|wingtiptoys\.com|tailspintoys\.com|woodgrovebank\.com|litwareinc\.com|proseware\.com|fourthcoffee\.com|alpineskihouse\.com|[\w-]+\.(?:test|invalid|example|localhost))$|^localhost$/i;

/** Public services: the client-specific labels before these suffixes are redacted, the suffix stays. */
const SERVICE_SUFFIXES = [
    'servicebus.windows.net', 'blob.core.windows.net', 'queue.core.windows.net', 'table.core.windows.net', 'file.core.windows.net', 'dfs.core.windows.net',
    'web.core.windows.net', 'database.windows.net', 'search.windows.net', 'redis.cache.windows.net', 'vault.azure.net', 'managedhsm.azure.net',
    'scm.azurewebsites.net', 'azurewebsites.net', 'management.azure-api.net', 'developer.azure-api.net', 'azure-api.net', 'documents.azure.com',
    'mongo.cosmos.azure.com', 'table.cosmos.azure.com', 'postgres.database.azure.com', 'mysql.database.azure.com', 'openai.azure.com',
    'cognitiveservices.azure.com', 'azurecr.io', 'azure-devices.net', 'eventgrid.azure.net', 'servicebus.usgovcloudapi.net', 'cloudapp.azure.com',
    'cloudapp.net', 'azurefd.net', 'azureedge.net', 'trafficmanager.net', 'azurestaticapps.net', 'azurecontainerapps.io', 'logic.azure.com',
    'onmicrosoft.com', 'sharepoint.com', 'dynamics.com', 'my.salesforce.com', 'lightning.force.com', 'force.com', 'service-now.com', 'okta.com',
    'oktapreview.com', 'auth0.com', 'atlassian.net', 'visualstudio.com', 'b2clogin.com', 'webhook.office.com', 's3.amazonaws.com', 'amazonaws.com',
    'herokuapp.com', 'ondigitalocean.app', 'github.io', 'zendesk.com', 'freshdesk.com', 'myshopify.com', 'workday.com', 'successfactors.com',
    'ondemand.com', 'hana.ondemand.com', 'cfapps.eu10.hana.ondemand.com',
].sort((a, b) => b.length - a.length);
/** Public hosts kept as they are (vendor APIs, schema and documentation sites). */
const PUBLIC_DOMAINS = ['microsoft.com', 'microsoftonline.com', 'windows.net', 'azure.com', 'azure.net', 'azure-api.net', 'microsoft365.com',
    'office.com', 'office365.com', 'office.net', 'live.com', 'outlook.com', 'aka.ms', 'msft.net', 'msecnd.net', 'visualstudio.com', 'github.com',
    'githubusercontent.com', 'json-schema.org', 'schema.org', 'w3.org', 'xmlsoap.org', 'openxmlformats.org', 'ietf.org', 'oasis-open.org', 'iso.org',
    'gs1.org', 'unece.org', 'x12.org', 'anthropic.com', 'openai.com', 'googleapis.com', 'google.com', 'gstatic.com', 'ibm.com', 'cloud.ibm.com',
    'npmjs.com', 'npmjs.org', 'nuget.org', 'pypi.org', 'python.org', 'mozilla.org', 'apache.org', 'swagger.io', 'openapis.org', 'stackoverflow.com',
    'wikipedia.org', 'atlassian.com', 'salesforce.com', 'servicenow.com', 'sap.com', 'oracle.com', 'slack.com', 'twilio.com', 'sendgrid.com',
    'sendgrid.net', 'stripe.com', 'docusign.net', 'docusign.com', 'shopify.com', 'zendesk.com', 'amazon.com', 'aws.amazon.com', 'cloudflare.com',
    'letsencrypt.org', 'digicert.com', 'nist.gov', 'gov.uk', 'europa.eu', 'example.com', 'example.org', 'example.net'];

export type HostDecision = { keep: true } | { keep: false; suffix?: string };

/** Keep a host, or redact it (keeping a public service suffix so the model still knows the service). */
export function hostDecision(rawHost: string, allowHosts: string[]): HostDecision {
    const host = rawHost.toLowerCase().replace(/\.$/, '');
    if (!host || FICTIONAL_DOMAIN.test(host)) { return { keep: true }; }
    if (allowHosts.some(a => host === a || host.endsWith(`.${a}`))) { return { keep: true }; }
    for (const s of SERVICE_SUFFIXES) {
        if (host === s) { return { keep: true }; }
        if (host.endsWith(`.${s}`)) { return { keep: false, suffix: s }; }
    }
    if (PUBLIC_DOMAINS.some(d => host === d || host.endsWith(`.${d}`))) { return { keep: true }; }
    return { keep: false };
}

/** Top-level domains a bare host in prose must end with (kept short to avoid code like `logger.info`). */
export const HOST_TLDS_LONG = 'com|net|org|biz|cloud|local|internal|corp|lan|intra|intranet|gov|edu|mil';
/** Short TLDs collide with field paths ("buyer.id", "created.at", "timeout.ms"): two labels are needed before them. */
export const HOST_TLDS_SHORT = 'io|ai|co|me|uk|de|fr|nl|in|au|ca|ch|se|no|dk|fi|be|at|es|it|ie|jp|cn|sg|nz|br|mx|za|us|eu|pl|pt|cz|hu|ro|gr|tr|ae|sa|hk|tw|kr|my|ph|th|vn|id|ar|cl|ms';
