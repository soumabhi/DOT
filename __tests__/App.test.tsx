import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import App from '../App';
import WelcomeScreen from '../src/screens/WelcomeScreen';
import RecordingsScreen from '../src/screens/RecordingsScreen';

jest.mock('lucide-react-native', () => new Proxy({}, { get: () => 'Icon' }));
jest.mock('react-native-svg', () => ({
  __esModule: true,
  default: 'Svg',
  Defs: 'Defs',
  Ellipse: 'Ellipse',
  LinearGradient: 'LinearGradient',
  Path: 'Path',
  Rect: 'Rect',
  Stop: 'Stop',
}));
jest.mock('@op-engineering/op-sqlite', () => ({ open: jest.fn() }));
jest.mock('@react-native-async-storage/async-storage', () => ({ getItem: jest.fn().mockResolvedValue(null), setItem: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@dr.pogodin/react-native-fs', () => ({}));
jest.mock('llama.rn', () => ({}));
jest.mock('react-native-sherpa-onnx/stt', () => ({}));
jest.mock('react-native-sherpa-onnx/enhancement', () => ({}));
jest.mock('react-native-sherpa-onnx/download', () => ({ ModelCategory: {} }));
jest.mock('@react-native-rag/op-sqlite', () => ({}));
jest.mock('react-native-safe-area-context', () =>
  require('react-native-safe-area-context/jest/mock').default,
);

jest.mock('../src/native/CallRecorder', () => ({
  CR: {
    status: async () => null,
    live: async () => null,
    list: async () => [],
    pendingPrompts: async () => [],
    consumeLaunchRecording: async () => null,
    getConfig: async () => ({}),
    setConfig: async () => ({}),
  },
  onEvent: () => () => {},
  useLive: () => null,
  useRecordings: () => [[], () => {}, false],
}));
jest.mock('../src/native/Reminders', () => ({ Reminders: { consumeLaunch: async () => false } }));

test('opens Recordings from the DOT welcome screen', async () => {
  let app!: ReactTestRenderer;
  await act(async () => {
    app = create(<App />);
  });

  try {
    await act(async () => {
      app.root.findByType(WelcomeScreen).props.onContinue();
    });

    expect(app.root.findAllByType(RecordingsScreen)).toHaveLength(1);
  } finally {
    await act(async () => {
      app.unmount();
    });
  }
});
