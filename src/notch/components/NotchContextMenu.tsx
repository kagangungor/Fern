import { motion } from 'framer-motion';
import { Power, RotateCw, Settings } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';

const MENU_EXIT = { opacity: 0, transition: { duration: 0.09, ease: 'easeOut' as const } };

const NOTCH_MODES = ['fixed', 'smart', 'peek'] as const;
type NotchModeOption = (typeof NOTCH_MODES)[number];

interface NotchContextMenuProps {
  t: (key: string) => string;
  notchMode: string;
  onSelectNotchMode: (mode: NotchModeOption) => void;
  onOpenSettings: () => void;
  onClose: () => void;
}

export function NotchContextMenu({
  t,
  notchMode,
  onSelectNotchMode,
  onOpenSettings,
  onClose,
}: NotchContextMenuProps) {
  return (
    <motion.div
      key="notch-context-menu"
      className="notch-menu"
      role="menu"
      aria-label={t('notchmenu.mode')}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
      onWheel={(e) => e.stopPropagation()}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={MENU_EXIT}
      transition={{ duration: 0.12, ease: 'easeOut' }}
    >
      <div className="notch-menu-mode-row">
        <span className="notch-menu-mode-label">{t('notchmenu.mode')}</span>
        <div className="notch-menu-modes" role="group" aria-label={t('notchmenu.mode')}>
          {NOTCH_MODES.map((mode) => {
            const active = notchMode === mode;
            return (
              <button
                key={mode}
                type="button"
                className={`notch-menu-mode-btn${active ? ' active' : ''}`}
                aria-pressed={active}
                onClick={() => {
                  onSelectNotchMode(mode);
                  onClose();
                }}
              >
                {t(`common.${mode}`)}
              </button>
            );
          })}
        </div>
      </div>

      <div className="notch-menu-sep" />

      <div className="notch-menu-actions">
        <button
          type="button"
          className="notch-menu-item"
          role="menuitem"
          onClick={() => {
            onClose();
            onOpenSettings();
          }}
        >
          <Settings size={14} strokeWidth={2} />
          <span>{t('notchmenu.settings')}</span>
        </button>
        <button
          type="button"
          className="notch-menu-item"
          role="menuitem"
          onClick={() => {
            onClose();
            invoke('restart_fern').catch(() => {});
          }}
        >
          <RotateCw size={14} strokeWidth={2} />
          <span>{t('notchmenu.restart')}</span>
        </button>
        <button
          type="button"
          className="notch-menu-item notch-menu-item--danger"
          role="menuitem"
          onClick={() => {
            onClose();
            invoke('quit_fern').catch(() => {});
          }}
        >
          <Power size={14} strokeWidth={2} />
          <span>{t('notchmenu.quit')}</span>
        </button>
      </div>
    </motion.div>
  );
}
