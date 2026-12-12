/* The extension's native UI: one Worker for the dialog, registered under
 * its manifest id. The Templates application is Frame UI (app/main.tsx). */
import { register } from '@attricat/extension';
import { GenerateDialog } from './GenerateDialog';

register('generate-dialog', GenerateDialog);
