import { withDatabaseRetry } from '@/lib/db/mongoose';
import {
  ApplicationSettingsModel,
  IApplicationSettings,
} from '@/lib/db/models/ApplicationSettings';

export async function getOrCreateSettings(): Promise<IApplicationSettings> {
  return withDatabaseRetry(async () => {
    const settings = await ApplicationSettingsModel.findOneAndUpdate(
      { singletonKey: 'asik_t2_morning' },
      { $setOnInsert: { singletonKey: 'asik_t2_morning' } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    return settings;
  });
}
