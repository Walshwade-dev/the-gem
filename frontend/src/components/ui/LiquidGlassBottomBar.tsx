// ============================================================================
// The Gem: Liquid Glass Bottom Navigation Bar
// Mimics frosted translucent glass dock with smooth pill active indicators
// ============================================================================

import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Platform, Animated, Easing } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { THEME } from '../../constants/theme';
import { TextScaleContext } from '../../utils/setupTextZoom';

export type MainAppTab = 'sales' | 'catalog' | 'credits' | 'profile';

const BOTTOM_TABS: {
  id: MainAppTab;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  activeIcon: keyof typeof Ionicons.glyphMap;
}[] = [
  { id: 'sales', label: 'Sales', icon: 'flash-outline', activeIcon: 'flash' },
  { id: 'catalog', label: 'Products', icon: 'cube-outline', activeIcon: 'cube' },
  { id: 'credits', label: 'Ledger', icon: 'book-outline', activeIcon: 'book' },
  { id: 'profile', label: 'Profile', icon: 'person-circle-outline', activeIcon: 'person-circle' },
];

interface LiquidGlassBottomBarProps {
  activeTab: MainAppTab;
  onTabChange: (tab: MainAppTab) => void;
  isDarkMode?: boolean;
  creditBadgeCount?: number;
}

export const LiquidGlassBottomBar: React.FC<LiquidGlassBottomBarProps> = React.memo(({
  activeTab,
  onTabChange,
  isDarkMode = false,
  creditBadgeCount = 0,
}) => {
  const insets = useSafeAreaInsets();
  const tabs = BOTTOM_TABS;

  const [dockWidth, setDockWidth] = useState(0);
  const [visualTab, setVisualTab] = useState<MainAppTab>(activeTab);
  const activeIndex = Math.max(0, tabs.findIndex((t) => t.id === visualTab));
  const slideAnim = useRef(new Animated.Value(activeIndex)).current;

  useEffect(() => {
    setVisualTab(activeTab);
  }, [activeTab]);

  useEffect(() => {
    Animated.timing(slideAnim, {
      toValue: activeIndex,
      duration: 140,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [activeIndex, slideAnim]);

  const handleTabPress = (tab: { id: MainAppTab; label: string }) => {
    if (tab.id === visualTab) return;
    setVisualTab(tab.id);
    requestAnimationFrame(() => {
      onTabChange(tab.id);
    });
  };

  // paddingHorizontal (4 * 2 = 8)
  const pillWidth = dockWidth > 8 ? (dockWidth - 8) / tabs.length : 0;
  const pillTranslateX = slideAnim.interpolate({
    inputRange: tabs.map((_, idx) => idx),
    outputRange: tabs.map((_, idx) => idx * pillWidth),
  });

  return (
    <View pointerEvents="box-none" style={[styles.outerContainer, { paddingBottom: Math.max(insets.bottom, 8) + 6 }]}>
      <TextScaleContext.Provider value={1}>
        <View
          style={[styles.glassDock, isDarkMode && styles.glassDockDark]}
          onLayout={(e) => setDockWidth(e.nativeEvent.layout.width)}
        >
          {pillWidth > 0 && (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.activePill,
                isDarkMode && styles.activePillDark,
                {
                  width: pillWidth,
                  transform: [{ translateX: pillTranslateX }],
                },
              ]}
            />
          )}
          {tabs.map((tab) => {
            const isActive = visualTab === tab.id;
            return (
              <TouchableOpacity
                key={tab.id}
                style={styles.tabItem}
                onPress={() => handleTabPress(tab)}
                activeOpacity={0.75}
                accessibilityLabel={tab.label}
              >
                <View style={styles.iconWrapper}>
                  <Ionicons
                    name={isActive ? tab.activeIcon : tab.icon}
                    size={20}
                    color={
                      isActive
                        ? '#FFFFFF'
                        : (isDarkMode ? '#CFE9EC' : '#64748B')
                    }
                  />
                  {tab.id === 'credits' && creditBadgeCount > 0 && (
                    <View style={styles.badgePill}>
                      <Text style={styles.badgeText}>{creditBadgeCount}</Text>
                    </View>
                  )}
                </View>
                <Text
                  numberOfLines={1}
                  style={[
                    styles.tabLabel,
                    {
                      color: isActive
                        ? '#FFFFFF'
                        : (isDarkMode ? '#CFE9EC' : '#64748B'),
                    },
                  ]}
                >
                  {tab.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </TextScaleContext.Provider>
    </View>
  );
});

const styles = StyleSheet.create({
  outerContainer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
    paddingHorizontal: 16,
    zIndex: 99,
  },
  glassDock: {
    position: 'relative',
    width: '100%',
    maxWidth: 480,
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.88)',
    borderRadius: 24,
    padding: 4,
    borderWidth: 0.75,
    borderColor: '#DADCE0',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.08,
    shadowRadius: 16,
    elevation: 8,
    ...(Platform.OS === 'web' ? ({
      backdropFilter: 'blur(20px)',
      WebkitBackdropFilter: 'blur(20px)',
    } as any) : {}),
  },
  glassDockDark: {
    backgroundColor: 'rgba(37, 106, 113, 0.88)',
    borderColor: '#7AB5BC',
    shadowColor: '#0D2C30',
    shadowOpacity: 0.35,
  },
  activePill: {
    position: 'absolute',
    left: 4,
    top: 4,
    bottom: 4,
    borderRadius: 20,
    backgroundColor: THEME.colors.primary,
  },
  activePillDark: {
    backgroundColor: '#0891B2',
    borderWidth: 0.75,
    borderColor: 'rgba(240, 253, 250, 0.25)',
  },
  tabItem: {
    flex: 1,
    zIndex: 1,
    height: 52,
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    borderRadius: 20,
  },
  tabLabel: {
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 0.15,
  },
  iconWrapper: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgePill: {
    position: 'absolute',
    top: -4,
    right: -10,
    backgroundColor: '#DC2626',
    borderRadius: 8,
    paddingHorizontal: 4,
    paddingVertical: 1,
    minWidth: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '800',
  },
});
