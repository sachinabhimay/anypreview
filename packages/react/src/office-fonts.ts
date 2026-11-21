/**
 * Optional: open fonts with the same metrics as the common Office fonts, so Word and Excel
 * documents keep their line breaks and column fits on machines without Microsoft fonts.
 *
 *   Calibri → Carlito, Cambria → Caladea, Arial → Arimo, Times New Roman → Tinos, Courier New → Cousine
 *
 * Install the @fontsource packages (optional peer dependencies), then import once:
 *   import '@doc-preview/react/office-fonts';
 * Font files are split by script (unicode-range), so browsers fetch only what a document uses.
 */
import '@fontsource/carlito/400.css';
import '@fontsource/carlito/400-italic.css';
import '@fontsource/carlito/700.css';
import '@fontsource/carlito/700-italic.css';
import '@fontsource/caladea/400.css';
import '@fontsource/caladea/400-italic.css';
import '@fontsource/caladea/700.css';
import '@fontsource/caladea/700-italic.css';
import '@fontsource/arimo/400.css';
import '@fontsource/arimo/400-italic.css';
import '@fontsource/arimo/700.css';
import '@fontsource/arimo/700-italic.css';
import '@fontsource/tinos/400.css';
import '@fontsource/tinos/400-italic.css';
import '@fontsource/tinos/700.css';
import '@fontsource/tinos/700-italic.css';
import '@fontsource/cousine/400.css';
import '@fontsource/cousine/700.css';
