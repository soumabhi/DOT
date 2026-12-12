import { autoTranscribeRecording } from '../src/services/autoTranscription';
import { CR } from '../src/native/CallRecorder';
import { processCall } from '../src/services/pipeline';

jest.mock('../src/native/CallRecorder', () => ({ CR: {
  getConfig: jest.fn(async () => ({ transcriptMode: 'auto' })),
  list: jest.fn(async () => [{ id: 'recording' }]),
  pendingPrompts: jest.fn(async () => [{ kind: 'transcript', id: 'prompt', auto: true, recordingId: 'recording' }]),
  clearPrompt: jest.fn(async () => {}),
} }));
jest.mock('../src/services/pipeline', () => ({ processCall: jest.fn(async () => {}) }));
jest.mock('../src/services/storage', () => ({ getSettings: jest.fn(async () => ({})) }));
jest.mock('../src/services/voiceInput', () => ({ canUseSpeech: () => true }));
jest.mock('../src/ui/prefs', () => ({ loadUi: jest.fn(async () => ({ aiEnabled: true })) }));

test('background recorder starts the offline pipeline and clears only its completed request', async () => {
  await autoTranscribeRecording({ recordingId: 'recording' });
  expect(processCall).toHaveBeenCalledWith('recording', { id: 'recording' }, true);
  expect(CR.clearPrompt).toHaveBeenCalledWith('prompt');
});
