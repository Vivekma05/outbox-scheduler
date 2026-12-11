import Papa from 'papaparse';

// Match the server's accepted email format, including aliases with a plus sign.
const address = /^(?!\.)(?!.*\.\.)([a-z0-9_'+.\-]*)[a-z0-9_+\-]@([a-z0-9][a-z0-9\-]*\.)+[a-z]{2,}$/i;

export function typedAddresses(value: string) {
  const tokens = value.split(/[,;\s]+/).filter(Boolean);
  const invalid = tokens.find(token => !address.test(token));
  if (invalid) throw new Error('Check the recipient address “' + invalid.slice(0, 60) + '”.');
  return tokens.map(token => token.toLowerCase());
}

export function combine(existing: string[], incoming: string[]) {
  const unique = [...new Set([...existing, ...incoming])];
  if (unique.length > 5000) throw new Error('A list can contain up to 5,000 unique email addresses.');
  return unique;
}

export async function readList(file: File) {
  if (!/\.(csv|txt)$/i.test(file.name)) throw new Error('Choose a CSV or text file.');
  if (file.size > 5 * 1024 * 1024) throw new Error('Choose a list smaller than 5 MB.');
  const parsed = Papa.parse<string[]>(await file.text(), { skipEmptyLines: true });
  const addresses: string[] = [];
  let skipped = 0;
  for (const row of parsed.data) {
    for (const cell of row) {
      for (const token of cell.split(/[\s,;<>"]+/)) {
        if (!token.includes('@')) continue;
        if (address.test(token)) addresses.push(token.toLowerCase());
        else skipped++;
      }
    }
  }
  if (!addresses.length) throw new Error('No valid email addresses found in this file.');
  return { addresses, skipped };
}
