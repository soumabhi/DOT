import { CR } from '../native/CallRecorder';
import { deleteCall } from './storage';
import { removeCallFromIndex } from './vectorIndex';

export async function removeRecordings(ids: string[]): Promise<number> {
  const removed = await CR.remove(ids);
  const remaining = new Set((await CR.list()).map(record => record.id));
  for (const id of ids) {
    if (remaining.has(id)) continue;
    await deleteCall(id);
    await removeCallFromIndex(id).catch(() => {});
  }
  return removed;
}
