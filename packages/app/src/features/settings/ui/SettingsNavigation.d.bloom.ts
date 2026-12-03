export type SettingsPage = "general" | "usage" | "limits" | "connectors" | "accounts" | "storage" | "security" | "personalization" | "memory" | "proactive" | "skills" | "writing-style" | "external-agents" | "devices" | "local-models";
export declare const SettingsPage: { readonly general: "general"; readonly usage: "usage"; readonly limits: "limits"; readonly connectors: "connectors"; readonly accounts: "accounts"; readonly storage: "storage"; readonly security: "security"; readonly personalization: "personalization"; readonly memory: "memory"; readonly proactive: "proactive"; readonly skills: "skills"; readonly writingStyle: "writing-style"; readonly externalAgents: "external-agents"; readonly devices: "devices"; readonly localModels: "local-models" };
export interface SettingsEntry {
  readonly page: SettingsPage;
  readonly labelKey: string;
}
export interface SettingsGroup {
  readonly titleKey: string;
  readonly entries: readonly SettingsEntry[];
}
export declare function settingsNavigation(signedIn: boolean): readonly SettingsGroup[];
