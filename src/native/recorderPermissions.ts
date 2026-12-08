import { PermissionsAndroid, Platform } from 'react-native';

export async function requestRecorderPermissions() {
  if (Platform.OS !== 'android') return true;
  const permissions = PermissionsAndroid.PERMISSIONS;
  const requested = [
    permissions.RECORD_AUDIO,
    permissions.READ_PHONE_STATE,
    permissions.READ_CALL_LOG,
    permissions.READ_CONTACTS,
    ...(Number(Platform.Version) >= 33 ? [permissions.POST_NOTIFICATIONS] : []),
  ];
  const missing = (await Promise.all(requested.map(async permission =>
    await PermissionsAndroid.check(permission) ? null : permission,
  ))).filter(permission => permission !== null);
  if (!missing.length) return true;
  const result = await PermissionsAndroid.requestMultiple(missing);
  return missing.every(permission => result[permission] === PermissionsAndroid.RESULTS.GRANTED);
}
