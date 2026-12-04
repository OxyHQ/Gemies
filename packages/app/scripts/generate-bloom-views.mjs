import { buildBloomViews } from '../../../scripts/build-bloom-views.mjs';

await buildBloomViews(import.meta.url, [
  ['AppNavigation', 'AppNavigation/AppNavigation', 'shell/AppNavigationView', false, 'react'],
  ['SkillImportBody', 'SkillImport/SkillImportBody', 'features/skills/ui/SkillImportBodyDOM'],
]);
