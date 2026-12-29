/** Reads a CSV file as text; Arabic files from older Excel are not in UTF-8. */
export async function readCsv(file: File): Promise<string> {
    const bytes = await file.arrayBuffer();
    const [a, b] = new Uint8Array(bytes);
    // "Unicode text" from Excel.
    if (a === 0xff && b === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
        return new TextDecoder('windows-1256').decode(bytes);
    }
}
