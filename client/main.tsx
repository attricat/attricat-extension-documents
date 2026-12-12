/* The extension's native UI: one Worker for both contributions, each
 * registered under its manifest id. */
import { register } from '@attricat/extension';
import { GenerateDialog } from './GenerateDialog';
import { Templates } from './TemplateEditor';

register('generate-dialog', GenerateDialog);
register('templates', Templates);
