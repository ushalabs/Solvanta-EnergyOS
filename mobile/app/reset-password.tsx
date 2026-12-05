import React, { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../src/theme/ThemeContext';
import { useAuth } from '../src/auth/AuthContext';

export default function ResetPasswordScreen() {
  const { token } = useLocalSearchParams<{ token?: string }>();
  const router = useRouter();
  const { tokens } = useTheme();
  const { resetPassword } = useAuth();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);

  const submit = async () => {
    if (!token || Array.isArray(token)) { setError('This password reset link is invalid.'); return; }
    if (password.length < 12 || !/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password) || !/[^A-Za-z0-9]/.test(password)) {
      setError('Use 12 or more characters with upper and lower case letters, a number, and a symbol.'); return;
    }
    if (password !== confirm) { setError('Passwords do not match.'); return; }
    setLoading(true); setError('');
    try { await resetPassword(token, password); setDone(true); }
    catch (reason: any) { setError(reason?.message || 'Unable to reset your password.'); }
    finally { setLoading(false); }
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: tokens.background }]}>
      <View style={[styles.card, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
        <Text style={[styles.title, { color: tokens.textPrimary }]}>{done ? 'Password updated' : 'Choose a new password'}</Text>
        {done ? <Text style={{ color: tokens.textSecondary, textAlign: 'center' }}>You can now sign in with your new password.</Text> : <>
          <TextInput accessibilityLabel="New password" placeholder="New password" placeholderTextColor={tokens.textSecondary} secureTextEntry value={password} onChangeText={setPassword} style={[styles.input, { color: tokens.textPrimary, borderColor: tokens.border }]} />
          <TextInput accessibilityLabel="Confirm new password" placeholder="Confirm new password" placeholderTextColor={tokens.textSecondary} secureTextEntry value={confirm} onChangeText={setConfirm} style={[styles.input, { color: tokens.textPrimary, borderColor: tokens.border }]} />
          {!!error && <Text style={{ color: tokens.redText }}>{error}</Text>}
          <TouchableOpacity disabled={loading} style={[styles.button, { backgroundColor: tokens.lime }]} onPress={submit}>
            {loading ? <ActivityIndicator color={tokens.onLime} /> : <Text style={{ color: tokens.onLime, fontWeight: '700' }}>Update Password</Text>}
          </TouchableOpacity>
        </>}
        {done && <TouchableOpacity style={[styles.button, { backgroundColor: tokens.lime }]} onPress={() => router.replace('/login')}><Text style={{ color: tokens.onLime, fontWeight: '700' }}>Continue to Sign In</Text></TouchableOpacity>}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({ container: { flex: 1, justifyContent: 'center', padding: 24 }, card: { gap: 14, padding: 24, borderWidth: 1, borderRadius: 18 }, title: { fontSize: 20, fontWeight: '700', textAlign: 'center', marginBottom: 8 }, input: { minHeight: 50, borderWidth: 1, borderRadius: 10, paddingHorizontal: 14 }, button: { minHeight: 46, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginTop: 4 } });
