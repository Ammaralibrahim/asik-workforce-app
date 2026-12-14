import {
  ApplicationSettingsModel,
  IApplicationSettings,
} from '@/lib/db/models/ApplicationSettings';

export async function getOrCreateSettings(): Promise<IApplicationSettings> {
  let settings = await ApplicationSettingsModel.findOne({
    singletonKey: 'asik_t2_morning',
  });
  if (!settings) {
    settings = await ApplicationSettingsModel.create({
      singletonKey: 'asik_t2_morning',
    });
  }
  return settings;
}
