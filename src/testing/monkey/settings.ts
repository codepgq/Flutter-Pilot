import { z } from 'zod';
import { monkeyDefaults, monkeyProfiles } from './model';
import { monkeyLivePolicy } from './live-policy';

export const monkeySettingsFile = 'monkey.json';
export const monkeySettingsSchema = z
  .object({
    monkeyDefaults: monkeyDefaults.optional(),
    monkeyProfiles: monkeyProfiles.optional(),
    monkeyLive: monkeyLivePolicy.optional(),
  })
  .strict();
export type MonkeySettingsDraft = z.input<typeof monkeySettingsSchema>;

export interface MonkeySettingsEditor {
  settings?: MonkeySettingsDraft;
  revision?: string;
  hasFile?: boolean;
  error?: string;
  saved?: boolean;
}
