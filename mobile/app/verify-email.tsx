import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CheckCircle2, XCircle } from 'lucide-react-native';
import { useTheme } from '../src/theme/ThemeContext';
import { useAuth } from '../src/auth/AuthContext';

export default function VerifyEmailScreen() {
  const { token } = useLocalSearchParams<{ token?: string }>();
  const router = useRouter();
  const { tokens } = useTheme();
  const { verifyEmail } = useAuth();
  const [state, setState] = useState<'loading' | 'success' | 'error'>('loading');

  useEffect(() => {
    if (!token || Array.isArray(token)) { setState('error'); return; }
    let active = true;
    verifyEmail(token).then(() => active && setState('success')).catch(() => active && setState('error'));
    return () => { active = false; };
  }, [token, verifyEmail]);

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: tokens.background }]}>
      <View style={[styles.card, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
        {state === 'loading' ? <ActivityIndicator color={tokens.limeText} /> : state === 'success'
          ? <CheckCircle2 color={tokens.greenText} size={30} /> : <XCircle color={tokens.redText} size={30} />}
        <Text style={[styles.title, { color: tokens.textPrimary }]}>
          {state === 'loading' ? 'Verifying email' : state === 'success' ? 'Email verified' : 'Verification link unavailable'}
        </Text>
        <Text style={[styles.copy, { color: tokens.textSecondary }]}>
          {state === 'loading' ? 'Please wait while we verify your address.' : state === 'success'
            ? 'Your Solvanta email address is verified.' : 'This link may have expired or already been used. Sign in to request another.'}
        </Text>
        {state !== 'loading' && <TouchableOpacity style={[styles.button, { backgroundColor: tokens.lime }]} onPress={() => router.replace('/login')}>
          <Text style={{ color: tokens.onLime, fontWeight: '700' }}>Continue to Sign In</Text>
        </TouchableOpacity>}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({ container: { flex: 1, justifyContent: 'center', padding: 24 }, card: { alignItems: 'center', gap: 14, padding: 24, borderWidth: 1, borderRadius: 18 }, title: { fontSize: 20, fontWeight: '700' }, copy: { textAlign: 'center', lineHeight: 21 }, button: { minHeight: 46, borderRadius: 12, paddingHorizontal: 20, alignItems: 'center', justifyContent: 'center', marginTop: 8 } });
