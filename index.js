/**
 * @format
 */

import { AppRegistry } from 'react-native';
import App from './App';
import { autoTranscribeRecording } from './src/services/autoTranscription';
import { name as appName } from './app.json';

AppRegistry.registerComponent(appName, () => App);
AppRegistry.registerHeadlessTask('DotAutoTranscript', () => autoTranscribeRecording);
