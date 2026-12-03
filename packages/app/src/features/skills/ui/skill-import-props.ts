export interface SkillImportFormProps {
  subtitle: string;
  placeholder: string;
  action: string;
  importing: string;
  pending: boolean;
  onImport(source: string): void;
}
