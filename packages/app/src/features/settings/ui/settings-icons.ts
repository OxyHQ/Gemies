import type { SettingsIcon } from '@oxy.so/bloom/settings-modal';
import type { SettingsPage } from './SettingsNavigation.bloom';
import { RiSettings6Line } from '@oxy.so/bloom/icons/RiSettings6Line';
import { RiBankCardLine } from '@oxy.so/bloom/icons/RiBankCardLine';
import { RiDashboardLine } from '@oxy.so/bloom/icons/RiDashboardLine';
import { RiPlugLine } from '@oxy.so/bloom/icons/RiPlugLine';
import { RiChat3Line } from '@oxy.so/bloom/icons/RiChat3Line';
import { RiDatabase2Line } from '@oxy.so/bloom/icons/RiDatabase2Line';
import { RiShieldLine } from '@oxy.so/bloom/icons/RiShieldLine';
import { RiPaletteLine } from '@oxy.so/bloom/icons/RiPaletteLine';
import { RiLightbulbFlashLine } from '@oxy.so/bloom/icons/RiLightbulbFlashLine';
import { RiQuillPenLine } from '@oxy.so/bloom/icons/RiQuillPenLine';
import { RiTerminalBoxLine } from '@oxy.so/bloom/icons/RiTerminalBoxLine';
import { RiSmartphoneLine } from '@oxy.so/bloom/icons/RiSmartphoneLine';
import { RiComputerLine } from '@oxy.so/bloom/icons/RiComputerLine';
import { RiNotification3Line } from '@oxy.so/bloom/icons/RiNotification3Line';
import { RiSparklingLine } from '@oxy.so/bloom/icons/RiSparklingLine';

export const settingsIcons: Record<SettingsPage, SettingsIcon> = {
  general: RiSettings6Line,
  usage: RiBankCardLine,
  limits: RiDashboardLine,
  connectors: RiPlugLine,
  accounts: RiChat3Line,
  storage: RiDatabase2Line,
  security: RiShieldLine,
  personalization: RiPaletteLine,
  memory: RiLightbulbFlashLine,
  proactive: RiNotification3Line,
  skills: RiSparklingLine,
  'writing-style': RiQuillPenLine,
  'external-agents': RiTerminalBoxLine,
  devices: RiSmartphoneLine,
  'local-models': RiComputerLine,
};
