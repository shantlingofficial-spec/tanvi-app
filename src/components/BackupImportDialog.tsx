import React from 'react';
import {ScrollView, useWindowDimensions, View} from 'react-native';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import type {OnDeviceBackupFile} from '../lib/backup';
import {useM3Colors} from '../theme/M3PaletteContext';
import MaterialDialogSurface from './ui/MaterialDialogSurface';
import AppText from './ui/Text';
import {TVFocusable} from './tv';

const formatFileMeta = (file: OnDeviceBackupFile): string => {
  const parts: string[] = [];
  if (file.size > 0) {
    parts.push(
      file.size >= 1024 * 1024
        ? `${(file.size / (1024 * 1024)).toFixed(1)} MB`
        : `${Math.max(1, Math.round(file.size / 1024))} KB`,
    );
  }
  if (file.mtime > 0) {
    parts.push(new Date(file.mtime).toLocaleString());
  }
  return parts.join(' · ');
};

/**
 * TV-friendly backup file chooser for devices without a usable system
 * document picker (Fire OS). Lists backup files in the on-device TANVI
 * folder so imports never leave the app.
 */
export default function BackupImportDialog({
  title,
  files,
  onClose,
  onSelect,
}: {
  title: string;
  files: OnDeviceBackupFile[];
  onClose: () => void;
  onSelect: (file: OnDeviceBackupFile) => void;
}) {
  const colors = useM3Colors();
  const {height} = useWindowDimensions();
  return (
    <MaterialDialogSurface
      visible
      onDismiss={onClose}
      style={{maxHeight: Math.max(200, height - 48)}}>
      <ScrollView style={{flexShrink: 1}} showsVerticalScrollIndicator={false}>
        <View style={{flexDirection: 'row', alignItems: 'center', marginBottom: 8}}>
          <AppText role="titleLarge" style={{flex: 1, color: colors.onSurface}}>
            {title}
          </AppText>
          <TVFocusable
            registerScreenFocus={false}
            accessibilityRole="button"
            accessibilityLabel="Close backup list"
            onPress={onClose}
            borderRadius={22}
            style={{
              width: 44,
              height: 44,
              borderRadius: 22,
              alignItems: 'center',
              justifyContent: 'center',
            }}>
            <MaterialCommunityIcons
              name="close"
              size={24}
              color={colors.onSurfaceVariant}
            />
          </TVFocusable>
        </View>
        <AppText role="bodyMedium" style={{color: colors.onSurfaceVariant, marginBottom: 12}}>
          Backup files saved on this device:
        </AppText>
        {files.length === 0 ? (
          <AppText role="bodyMedium" style={{color: colors.onSurfaceVariant}}>
            No backup files found yet. Export a backup first — it will appear here.
          </AppText>
        ) : (
          files.map((file, index) => (
            <TVFocusable
              key={file.path}
              registerScreenFocus={false}
              accessibilityRole="button"
              accessibilityLabel={`Import ${file.name}`}
              hasTVPreferredFocus={index === 0}
              onPress={() => onSelect(file)}
              borderRadius={12}
              focusedStyle={{backgroundColor: colors.surfaceContainerHighest}}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                padding: 14,
                marginBottom: 8,
                borderRadius: 12,
                backgroundColor: colors.surfaceContainerHigh,
              }}>
              <MaterialCommunityIcons
                name="file-document-outline"
                size={26}
                color={colors.primary}
              />
              <View style={{flex: 1, minWidth: 0}}>
                <AppText
                  role="labelLargeEmphasized"
                  numberOfLines={1}
                  style={{color: colors.onSurface}}>
                  {file.name}
                </AppText>
                {formatFileMeta(file) ? (
                  <AppText role="bodySmall" style={{color: colors.onSurfaceVariant}}>
                    {formatFileMeta(file)}
                  </AppText>
                ) : null}
              </View>
              <MaterialCommunityIcons
                name="backup-restore"
                size={22}
                color={colors.onSurfaceVariant}
              />
            </TVFocusable>
          ))
        )}
      </ScrollView>
    </MaterialDialogSurface>
  );
}
