import { buildBloomViews } from '../../../scripts/build-bloom-views.mjs';

await buildBloomViews(import.meta.url, [
  ['SkillImportBody', 'SkillImport/SkillImportBody', 'features/skills/ui/SkillImportBodyDOM'],
  ['SkillShelf', 'SkillCatalogue/SkillShelf', 'features/skills/ui/SkillShelfDOM'],
  ['SkillBook', 'SkillCatalogue/SkillBook', 'features/skills/ui/SkillBookDOM'],
]);
