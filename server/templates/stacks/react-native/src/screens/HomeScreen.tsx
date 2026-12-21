import { Platform, StyleSheet, Text, View } from 'react-native';
import { API_BASE_URL } from '../services/api';

export function HomeScreen() {
  return (
    <View style={styles.wrapper}>
      <Text style={styles.title}>Application Mobile React Native</Text>
      <Text style={styles.subtitle}>
        Plateforme active : {Platform.OS} · React Native 0.89 · Expo SDK 58
      </Text>
      <Text style={styles.meta}>API : {API_BASE_URL}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
    gap: 8,
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
    color: '#F1F5F9',
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 13,
    color: '#94A3B8',
    textAlign: 'center',
  },
  meta: {
    marginTop: 8,
    fontSize: 12,
    color: '#61DAFB',
    textAlign: 'center',
  },
});
