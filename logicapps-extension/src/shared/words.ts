/** The words of a name in any style, lower case: "queueName", "Queue Name" and "queue_name" → ["queue", "name"]. */
export function extractWords(s: string): string[] {
    return s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}
