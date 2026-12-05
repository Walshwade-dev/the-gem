import React, { useMemo, useRef } from 'react';
import { PanResponder, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppStore } from '../../store/useAppStore';
import { TextScaleContext } from '../../utils/setupTextZoom';

interface PinchZoomWrapperProps {
  children: React.ReactNode;
}

function getTouchDistance(touches: ReadonlyArray<{ pageX: number; pageY: number }>): number {
  if (touches.length < 2) return 0;
  const dx = touches[0].pageX - touches[1].pageX;
  const dy = touches[0].pageY - touches[1].pageY;
  return Math.hypot(dx, dy);
}

/**
 * Two-finger pinch-to-zoom gesture controller for text magnification.
 * Scales typography cleanly so Flexbox reflows without deforming cards or layouts.
 * Single-finger taps and scrolling pass straight through untouched.
 */
export const PinchZoomWrapper: React.FC<PinchZoomWrapperProps> = ({ children }) => {
  const uiTextScale = useAppStore((s) => s.uiTextScale);
  const setUiTextScale = useAppStore((s) => s.setUiTextScale);

  const startDistRef = useRef<number>(0);
  const startScaleRef = useRef<number>(1);
  const currentScaleRef = useRef<number>(uiTextScale);
  currentScaleRef.current = uiTextScale;

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onStartShouldSetPanResponderCapture: () => false,
        onMoveShouldSetPanResponder: (evt) => evt.nativeEvent.touches.length === 2,
        onMoveShouldSetPanResponderCapture: (evt) => evt.nativeEvent.touches.length === 2,
        onPanResponderTerminationRequest: (evt) => evt.nativeEvent.touches.length < 2,
        onPanResponderGrant: (evt) => {
          const dist = getTouchDistance(evt.nativeEvent.touches);
          if (dist > 0) {
            startDistRef.current = dist;
            startScaleRef.current = currentScaleRef.current;
          }
        },
        onPanResponderMove: (evt) => {
          if (evt.nativeEvent.touches.length !== 2) return;
          const dist = getTouchDistance(evt.nativeEvent.touches);
          if (startDistRef.current <= 0) {
            startDistRef.current = dist;
            startScaleRef.current = currentScaleRef.current;
            return;
          }
          const raw = startScaleRef.current * (dist / startDistRef.current);
          const stepped = Math.round(raw * 20) / 20;
          if (Math.abs(stepped - currentScaleRef.current) >= 0.05) {
            setUiTextScale(stepped);
          }
        },
        onPanResponderRelease: () => {
          startDistRef.current = 0;
        },
        onPanResponderTerminate: () => {
          startDistRef.current = 0;
        },
      }),
    [setUiTextScale]
  );

  return (
    <View style={{ flex: 1, width: '100%' }} {...panResponder.panHandlers}>
      {children}
    </View>
  );
};

export const ZoomControlsOverlay: React.FC = () => {
  const uiTextScale = useAppStore((s) => s.uiTextScale);
  const setUiTextScale = useAppStore((s) => s.setUiTextScale);
  const insets = useSafeAreaInsets();

  const scale = uiTextScale || 1;
  const isZoomed = Math.abs(scale - 1) > 0.01;
  if (!isZoomed) return null;

  return (
    <View
      pointerEvents="box-none"
      style={{
        position: 'absolute',
        right: 14,
        bottom: Math.max(insets.bottom, 12) + 84,
        zIndex: 1000,
        elevation: 20,
      }}
    >
      <TextScaleContext.Provider value={1}>
        <View
          style={{
            backgroundColor: 'rgba(15, 23, 42, 0.94)',
            paddingHorizontal: 12,
            paddingVertical: 8,
            borderRadius: 999,
            borderWidth: 1,
            borderColor: 'rgba(94, 234, 212, 0.45)',
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            shadowColor: '#000000',
            shadowOffset: { width: 0, height: 4 },
            shadowOpacity: 0.28,
            shadowRadius: 8,
            elevation: 20,
          }}
        >
          <TouchableOpacity
            onPress={() => setUiTextScale(scale - 0.1)}
            hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
          >
            <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '900' }}>A-</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setUiTextScale(1)}
            hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
          >
            <Text style={{ color: '#5EEAD4', fontSize: 11, fontWeight: '800' }}>
              {Math.round(scale * 100)}% • Reset
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setUiTextScale(scale + 0.1)}
            hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
          >
            <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '900' }}>A+</Text>
          </TouchableOpacity>
        </View>
      </TextScaleContext.Provider>
    </View>
  );
};
