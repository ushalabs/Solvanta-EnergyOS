// Reads monthly bill units on the device using Google ML Kit.
import { readTable, wordsFromElements, type OcrElement } from './engines/billHistory';

export const OCR_UNAVAILABLE = 'Reading a bill needs an updated app build. Enter the units below instead.';
export const PDF_UNAVAILABLE = 'PDF reading needs an updated Android build. Choose a photo or screenshot instead.';

export class BillReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BillReadError';
  }
}

type Recognizer = { recognize(uri: string): Promise<{ blocks: Array<{ lines: Array<OcrElement & { elements?: OcrElement[] }> }> }> };

/** Loaded only when a bill is read, so a build without the native module still opens the screen. */
function recognizer(): Recognizer {
  try {
    const module = require('@react-native-ml-kit/text-recognition');
    return module.default ?? module;
  } catch {
    throw new BillReadError(OCR_UNAVAILABLE);
  }
}

export function isPdfBill(asset: { name?: string | null; mimeType?: string | null }) {
  return asset.mimeType === 'application/pdf' || !!asset.name?.toLowerCase().endsWith('.pdf');
}

async function readPdf(uri: string) {
  const { requireOptionalNativeModule } = require('expo') as typeof import('expo');
  const reader = requireOptionalNativeModule<{ recognizePages(uri: string): Promise<OcrElement[][]> }>('SolvantaBillPdf');
  if (!reader) throw new BillReadError(PDF_UNAVAILABLE);
  let pages;
  try {
    pages = await reader.recognizePages(uri);
  } catch {
    throw new BillReadError('Choose a readable PDF with up to 3 pages and no password, or try a photo of the usage table.');
  }
  let best: Record<string, number> = {};
  for (const elements of pages) {
    const readings = readTable(wordsFromElements(elements));
    if (Object.keys(readings).length > Object.keys(best).length) best = readings;
  }
  return best;
}

export async function readBillOnDevice(asset: { uri: string; name?: string | null; mimeType?: string | null }) {
  const readings = isPdfBill(asset) ? await readPdf(asset.uri) : await readImage(asset.uri);
  return Object.keys(readings).sort().map(month => ({ month, units_kwh: readings[month] }));
}

async function readImage(uri: string) {
  let result;
  try {
    result = await recognizer().recognize(uri);
  } catch (error) {
    if (error instanceof BillReadError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    // A build made before the module was added has no native side to call.
    if (/native module|not linked|undefined is not an object|cannot read propert/i.test(message)) throw new BillReadError(OCR_UNAVAILABLE);
    throw new BillReadError('The bill could not be read. Choose a clear JPG or PNG of the usage table.');
  }
  const elements = result.blocks.flatMap(block => block.lines.flatMap(line => (line.elements?.length ? line.elements : [line])));
  return readTable(wordsFromElements(elements));
}
