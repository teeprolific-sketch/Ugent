import { useCallback, useEffect, useState } from 'react';
import { Linking, Pressable, View } from 'react-native';
import { Icon } from '@/components/Icon';
import { Group } from '@/components/kit';
import { Button, Field, Header, Row, Screen, Section, Segmented, Sheet, T, Toggle, useToast } from '@/components/ui';
import { ApiError, apiConfigured, ensureSession, hasSession, request } from '@/lib/api';
import { intlNumber } from '@/lib/actions';
import { useApp } from '@/store';
import { useColors } from '@/theme';

const FAQ: [string, string][] = [
  ['Does Ugent work without data?', 'Yes. Your plans, tasks, chat, reminders and focus mode all work offline. Ugent syncs and uses its smarter cloud answers when you are back online.'],
  ['Which languages can I use?', 'English, Pidgin, Yoruba, Igbo, Hausa and French. You can mix them in one message. Change the reply language in Settings, Language.'],
  ['Will Ugent send messages or call people by itself?', 'No. Ugent opens WhatsApp, SMS or the phone app with everything ready, and you press send or call. With "Ask before taking actions" on, it also asks before changing your plans.'],
  ['What happens when my plans change?', 'Tap "Plans changed?" on your schedule, or tell Ugent "I\'m stuck in traffic" or "Light don go". It moves flexible plans and never moves fixed ones.'],
  ['How do teams work?', 'On the Team plan you create a team and share the invite code. Plans and tasks you share show on everyone\'s team calendar and board. Personal items stay private.'],
  ['How do I cancel my plan?', 'Subscriptions are managed by the App Store or Google Play. Cancel in your store\'s subscriptions page; you keep your plan until the end of the month.'],
  ['How do I delete my data?', 'Settings, Privacy and memory, Delete my account and data. It is removed from your phone and from Ugent\'s servers.'],
];
const SUPPORT_WA = process.env.EXPO_PUBLIC_SUPPORT_WHATSAPP ?? '';
const SHARE_COUNT = 10;
interface SupportThread { id: string; topic: string; status: string; createdAt: string; message: string | null; messages: { id: string; from: 'you' | 'support'; body: string; at: string }[] }
const when = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const SUPPORT_EMAIL = process.env.EXPO_PUBLIC_SUPPORT_EMAIL ?? '';

export default function Help() {
  const c = useColors();
  const toast = useToast();
  const [open, setOpen] = useState<number | null>(0);
  const [topic, setTopic] = useState<'question' | 'problem' | 'idea'>('problem');
  const [msg, setMsg] = useState('');
  const [contact, setContact] = useState('');
  const [sending, setSending] = useState(false);
  const [share, setShare] = useState(false);
  const [threads, setThreads] = useState<SupportThread[]>([]);
  const [openThread, setOpenThread] = useState<SupportThread | null>(null);
  const [answer, setAnswer] = useState('');
  const chats = useApp((st) => st.messages);

  const load = useCallback(async () => {
    if (!apiConfigured()) return;
    try {
      if (!hasSession()) await ensureSession(useApp.getState().profile);
      const r = await request<{ requests: SupportThread[] }>('GET', '/api/support', undefined, 10000);
      setThreads(r.requests);
    } catch { /* offline: show nothing */ }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const send = async () => {
    setSending(true);
    const base = { topic, message: msg.trim(), contact: contact.trim() || undefined };
    // Only the last few messages, only text, only with the switch on. Support opens them with a reason, and they are deleted after the request closes.
    const shared = share && chats.length ? { consent: true as const, messages: chats.slice(-SHARE_COUNT).map((m) => ({ role: m.from === 'me' ? 'user' as const : 'assistant' as const, text: m.text.slice(0, 2000) })).filter((m) => m.text.trim()) } : undefined;
    try {
      await ensureSession(useApp.getState().profile);
      try {
        await request('POST', '/api/support', { ...base, ...(shared?.messages.length ? { shared } : {}) });
        toast(shared ? 'Sent with your recent chat. The Me AI team will get back to you here.' : 'Sent. The Me AI team will get back to you here.');
      } catch (e) {
        if (!(e instanceof ApiError && e.code === 'sharing_unavailable')) throw e;
        await request('POST', '/api/support', base);
        toast('Sent, but without your chat: sharing is not available right now.');
      }
      setMsg(''); setContact(''); setShare(false);
      void load();
    } catch (e) {
      toast(e instanceof ApiError && e.status ? e.message : 'You are offline. Try again when connected.');
    } finally { setSending(false); }
  };

  const reply = async () => {
    if (!openThread || !answer.trim()) return;
    try {
      await request('POST', `/api/support/${openThread.id}`, { text: answer.trim() });
      setAnswer(''); toast('Sent');
      await load();
      setOpenThread(null);
    } catch (e) { toast(e instanceof ApiError && e.status ? e.message : 'You are offline. Try again when connected.'); }
  };

  return (
    <Screen>
      <Header back title="Help and support" />
      <Section title="Common questions">
        <View style={{ gap: 8 }}>
          {FAQ.map(([q, a], i) => (
            <Pressable key={q} onPress={() => setOpen(open === i ? null : i)} accessibilityRole="button" accessibilityState={{ expanded: open === i }}
              style={{ backgroundColor: c.surface, borderRadius: 14, padding: 16, gap: 8 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <T v="strong" style={{ flex: 1 }}>{q}</T>
                <View style={{ transform: [{ rotate: open === i ? '90deg' : '0deg' }] }}><Icon name="chevR" color={c.muted} size={18} /></View>
              </View>
              {open === i && <T v="small">{a}</T>}
            </Pressable>
          ))}
        </View>
      </Section>
      {(SUPPORT_WA || SUPPORT_EMAIL) && (
        <Group title="Talk to us">
          {SUPPORT_WA ? <Row icon="chat" title="Chat with support on WhatsApp" sub={SUPPORT_WA} chevron onPress={() => Linking.openURL(`https://wa.me/${intlNumber(SUPPORT_WA)}`)} /> : null}
          {SUPPORT_EMAIL ? <Row icon="send" title="Email" sub={SUPPORT_EMAIL} /> : null}
        </Group>
      )}
      {apiConfigured() && threads.length > 0 && (
        <Group title="Your requests" note="Replies from the Me AI team appear here.">
          {threads.map((t) => {
            const last = t.messages[t.messages.length - 1];
            const answered = last?.from === 'support';
            return <Row key={t.id} icon={answered ? 'chat' : 'send'} title={t.message ? t.message.split('\n')[0].slice(0, 60) : 'Your request'}
              sub={`${answered ? 'New reply from support' : t.status === 'closed' ? 'Closed' : 'Waiting for support'} · ${when(t.createdAt)}`} chevron onPress={() => setOpenThread(t)} />;
          })}
        </Group>
      )}
      {apiConfigured() && (
        <Section title="Report a problem or share an idea">
          <Segmented value={topic} onChange={setTopic} options={[['problem', 'Problem'], ['question', 'Question'], ['idea', 'Idea']]} />
          <Field value={msg} onChangeText={setMsg} placeholder="Tell us what happened or what you'd like" multiline style={{ minHeight: 110, textAlignVertical: 'top', paddingTop: 14 }} accessibilityLabel="Your message" />
          <Field value={contact} onChangeText={setContact} placeholder="Phone or email for a reply (optional)" accessibilityLabel="Contact" />
          {chats.length > 0 && (
            <Row title={`Include my last ${Math.min(SHARE_COUNT, chats.length)} chat messages`} sub="Helps support see what happened. Only sent if you switch this on; kept private and deleted after your request closes."
              right={<Toggle value={share} onChange={setShare} label="Include my recent chat" />} />
          )}
          <Button label={sending ? 'Sending…' : 'Send'} disabled={msg.trim().length < 5 || sending} onPress={() => void send()} />
        </Section>
      )}
      <Sheet visible={!!openThread} onClose={() => setOpenThread(null)} title="Your request">
        {openThread && (
          <View style={{ gap: 10 }}>
            {openThread.message ? <View style={{ alignSelf: 'flex-end', backgroundColor: c.sky, borderRadius: 14, padding: 12, maxWidth: '85%' }}><T color={c.onSky}>{openThread.message}</T></View> : null}
            {openThread.messages.map((m) => (
              <View key={m.id} style={{ alignSelf: m.from === 'you' ? 'flex-end' : 'flex-start', backgroundColor: m.from === 'you' ? c.sky : c.surface, borderRadius: 14, padding: 12, maxWidth: '85%' }}>
                <T color={m.from === 'you' ? c.onSky : undefined}>{m.body}</T>
                <T v="small" muted={m.from !== 'you'} color={m.from === 'you' ? c.onSky : undefined}>{m.from === 'you' ? 'You' : 'Me AI support'} · {when(m.at)}</T>
              </View>
            ))}
            <Field value={answer} onChangeText={setAnswer} placeholder="Write a reply" multiline accessibilityLabel="Your reply" />
            <Button label="Send reply" disabled={!answer.trim()} onPress={() => void reply()} />
          </View>
        )}
      </Sheet>
    </Screen>
  );
}
