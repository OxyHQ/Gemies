import { buildBloomViews } from '../../../scripts/build-bloom-views.mjs';

await buildBloomViews(import.meta.url, [
  ['SkillImportBody', 'SkillImport/SkillImportBody', 'features/skills/ui/SkillImportBodyDOM'],
]);
