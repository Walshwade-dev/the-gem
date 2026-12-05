import React, { useEffect, useState } from 'react';
import {
  Alert,
  type AlertButton,
  type AlertOptions,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useAppStore } from '../../store/useAppStore';

interface QueuedAlert {
  id: number;
  title: string;
  message?: string;
  buttons: AlertButton[];
  cancelable: boolean;
}

type EnqueueFn = (item: QueuedAlert) => void;

let activeEnqueue: EnqueueFn | null = null;
let nextAlertId = 1;
const originalAlert = Alert.alert.bind(Alert);

/**
 * Replaces Android's native Alert.alert with a high-contrast themed dialog
 * so light/dark system themes never cause white-on-white unreadable text.
 */
export function installThemedAlert(): void {
  if (Platform.OS !== 'android') return;
  const alertObj = Alert as unknown as { __gemThemedAlertInstalled?: boolean };
  if (alertObj.__gemThemedAlertInstalled) return;
  alertObj.__gemThemedAlertInstalled = true;

  Alert.alert = (
    title: string,
    message?: string,
    buttons?: AlertButton[],
    options?: AlertOptions
  ) => {
    if (!activeEnqueue) {
      originalAlert(title, message, buttons, options);
      return;
    }
    const resolvedButtons: AlertButton[] =
      buttons && buttons.length > 0 ? buttons : [{ text: 'OK' }];
    activeEnqueue({
      id: nextAlertId++,
      title: String(title ?? ''),
      message: message ? String(message) : undefined,
      buttons: resolvedButtons,
      cancelable: options?.cancelable !== false,
    });
  };
}

export const AppAlertHost: React.FC = () => {
  const isDarkMode = useAppStore((s) => s.isDarkMode);
  const [queue, setQueue] = useState<QueuedAlert[]>([]);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    activeEnqueue = (item) => {
      setQueue((prev) => [...prev, item]);
    };
    return () => {
      activeEnqueue = null;
    };
  }, []);

  const current = queue[0] ?? null;
  if (Platform.OS !== 'android' || !current) return null;

  const dismiss = (onAfter?: AlertButton['onPress']) => {
    setQueue((prev) => prev.slice(1));
    if (onAfter) {
      setTimeout(() => {
        (onAfter as () => void)();
      }, 0);
    }
  };

  const handleRequestClose = () => {
    if (!current.cancelable) return;
    const cancelBtn = current.buttons.find((b) => b.style === 'cancel');
    dismiss(cancelBtn?.onPress);
  };

  const useRowLayout =
    current.buttons.length <= 2 &&
    current.buttons.every((b) => (b.text || 'OK').length <= 14);

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={handleRequestClose}
    >
      <Pressable
        style={styles.backdrop}
        onPress={current.cancelable ? handleRequestClose : undefined}
      >
        <Pressable
          style={[styles.card, isDarkMode ? styles.cardDark : styles.cardLight]}
          onPress={() => {}}
        >
          {current.title ? (
            <Text style={[styles.title, isDarkMode ? styles.titleDark : styles.titleLight]}>
              {current.title}
            </Text>
          ) : null}

          {current.message ? (
            <Text style={[styles.message, isDarkMode ? styles.messageDark : styles.messageLight]}>
              {current.message}
            </Text>
          ) : null}

          <View style={[styles.actionsWrap, useRowLayout ? styles.actionsRow : styles.actionsCol]}>
            {current.buttons.map((btn, idx) => {
              const isDestructive = btn.style === 'destructive';
              const isCancel = btn.style === 'cancel';
              const btnStyle = isDestructive
                ? styles.btnDestructive
                : isCancel
                  ? (isDarkMode ? styles.btnCancelDark : styles.btnCancelLight)
                  : styles.btnPrimary;
              const txtStyle = isDestructive
                ? styles.btnTextWhite
                : isCancel
                  ? (isDarkMode ? styles.btnTextLight : styles.btnTextDark)
                  : styles.btnTextWhite;

              return (
                <TouchableOpacity
                  key={`${current.id}-${idx}`}
                  style={[styles.btn, useRowLayout && { flex: 1 }, btnStyle]}
                  activeOpacity={0.82}
                  onPress={() => dismiss(btn.onPress)}
                >
                  <Text style={[styles.btnText, txtStyle]}>{btn.text || 'OK'}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.68)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 22,
  },
  card: {
    width: '100%',
    maxWidth: 400,
    borderRadius: 18,
    padding: 18,
    borderWidth: 1.25,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.3,
    shadowRadius: 18,
    elevation: 18,
  },
  cardLight: {
    backgroundColor: '#FFFFFF',
    borderColor: '#CBD5E1',
  },
  cardDark: {
    backgroundColor: '#1B4F55',
    borderColor: '#7AB5BC',
  },
  title: {
    fontSize: 17,
    fontWeight: '800',
    marginBottom: 8,
  },
  titleLight: {
    color: '#0F172A',
  },
  titleDark: {
    color: '#F0FDFA',
  },
  message: {
    fontSize: 14,
    lineHeight: 20,
  },
  messageLight: {
    color: '#334155',
  },
  messageDark: {
    color: '#E2F5F7',
  },
  actionsWrap: {
    marginTop: 18,
    gap: 8,
  },
  actionsRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  actionsCol: {
    flexDirection: 'column',
  },
  btn: {
    paddingVertical: 11,
    paddingHorizontal: 14,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnPrimary: {
    backgroundColor: '#0891B2',
  },
  btnDestructive: {
    backgroundColor: '#DC2626',
  },
  btnCancelLight: {
    backgroundColor: '#E2E8F0',
  },
  btnCancelDark: {
    backgroundColor: '#143C41',
    borderWidth: 1,
    borderColor: '#7AB5BC',
  },
  btnText: {
    fontSize: 13.5,
    fontWeight: '800',
  },
  btnTextWhite: {
    color: '#FFFFFF',
  },
  btnTextDark: {
    color: '#0F172A',
  },
  btnTextLight: {
    color: '#F0FDFA',
  },
});
