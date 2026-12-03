import { useImportSkill } from '@/features/skills/runtime/use-skills';
import { useTranslation } from '@/shared/i18n/use-translation';
import { SkillImportForm } from '@/features/skills/ui/skill-import-form';
import { toast } from '@oxy.so/bloom/toast';
import { Stack, useRouter } from 'expo-router';
import { useRef } from 'react';

/**
 * Importing a skill from a public repository.
 *
 * The same thing `npx skills add` does, and it accepts the same shapes: a
 * repository, a link to one, or a link into a single skill's directory. The
 * import is pinned to the commit it resolved, which is what stops an installed
 * skill from changing under the person using it.
 */

export default function ImportSkillScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const submitting = useRef(false);
  const importSkill = useImportSkill();

  const handleImport = async (source: string) => {
    if (submitting.current || !source.trim()) return;
    submitting.current = true;
    try {
      const result = await importSkill.mutateAsync({ source: source.trim() });
      toast.success(t('skills.imported', { count: result.skills.length }));
      if (result.rejected.length > 0) {
        toast.info(t('skills.importRejected', { count: result.rejected.length }));
      }
      router.replace('/(app)/skills');
    } catch (error) {
      const message = (error as { response?: { data?: { error?: { message?: string } } } }).response
        ?.data?.error?.message;
      toast.error(message ?? t('skills.importFailed'));
    } finally {
      submitting.current = false;
    }
  };

  return (
    <>
      <Stack.Screen options={{ title: t('skills.importTitle'), headerBackVisible: true }} />
      <SkillImportForm
        subtitle={t('skills.importSubtitle')}
        placeholder={t('skills.importPlaceholder')}
        action={t('skills.import')}
        importing={t('skills.importing')}
        pending={importSkill.isPending}
        onImport={handleImport}
      />
    </>
  );
}
