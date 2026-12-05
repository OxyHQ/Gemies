import { buildBloomViews } from '../../../scripts/build-bloom-views.mjs';

await buildBloomViews(import.meta.url, [
  [
    ['AppNavigation', 'AppNavigationBackdrop'],
    'AppNavigation/AppNavigation',
    'shell/AppNavigationView',
    false,
    'react',
  ],
  [
    'SidebarBottomToolbarControls',
    'AppNavigation/SidebarBottomToolbar',
    'shell/SidebarBottomToolbarControls',
    false,
    'react',
  ],
  [
    'DestinationSearch',
    'AppNavigation/DestinationSearch',
    'shared/ui/DestinationSearchView',
    false,
    'react',
  ],
  [
    ['NotificationsFeed', 'NotificationSkeleton'],
    'Notifications/Notifications',
    'features/notifications/ui/NotificationsView',
    false,
    'react',
  ],
  ['SkillImportBody', 'SkillImport/SkillImportBody', 'features/skills/ui/SkillImportBodyDOM'],
]);
