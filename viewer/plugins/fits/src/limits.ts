/** Safety limits for FITS documents. Images and tables are read by range, so the file cap guards against unbounded loops only. */
export const MAX_FILE_BYTES = 256 * 1024 * 1024;
/** A FITS structural block is 2880 bytes; headers and data are padded to whole blocks. */
export const BLOCK_BYTES = 2880;
export const CARD_BYTES = 80;
/** Upper bound for one HDU header's cards; the standard recommends far less, but compressed tables can carry many. */
export const MAX_HEADER_BYTES = 4 * 1024 * 1024;
export const MAX_HDUS = 64;
/** Largest image decoded for display; larger images keep a downsampled preview of their leading rows. */
export const MAX_IMAGE_PIXELS = 16 * 1024 * 1024;
/** How many values one table page prints; the UI and extract iterate the row window they need. */
export const MAX_TABLE_ROWS = 200_000;
export const MAX_TABLE_COLUMNS = 512;
/** Fixed-size cell strings are truncated so wide arrays cannot bloat a page. */
export const MAX_CELL_CHARS = 180;
