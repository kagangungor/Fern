import { AnimatePresence, motion } from 'framer-motion';
import { DeviceArt } from '../../devices/DeviceArt';
import { DeviceBatteryRing, DeviceBudsBattery } from '../DeviceAlerts';
import type { DeviceAlert } from '../types';
import { deviceAlertStatus } from '../utils';

interface NotchDeviceAlertProps {
  visible: boolean;
  deviceAlert: DeviceAlert | null;
  onExitComplete: () => void;
  onClickAlert: (usb?: boolean) => void;
}

export function NotchDeviceAlert({
  visible,
  deviceAlert,
  onExitComplete,
  onClickAlert,
}: NotchDeviceAlertProps) {
  return (
    <AnimatePresence onExitComplete={onExitComplete}>
      {visible && deviceAlert && (
        <motion.div
          key="device-alert"
          className="device-alert"
          onClick={(e) => {
            e.stopPropagation();
            onClickAlert(deviceAlert.usb);
          }}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, filter: 'blur(4px)', transition: { duration: 0.12 } }}
          transition={{ duration: 0.2 }}
        >
          <DeviceArt
            art={deviceAlert.art}
            phase={deviceAlert.connected ? 'play' : 'leave'}
            runId={deviceAlert.runId}
            size={60}
          />
          <div className="device-alert-text">
            <span className="device-alert-name">{deviceAlert.name}</span>
            <span className="device-alert-status">
              {deviceAlertStatus(deviceAlert.art, deviceAlert.connected, deviceAlert.usb)}
            </span>
          </div>
          {deviceAlert.connected && deviceAlert.buds ? (
            <DeviceBudsBattery buds={deviceAlert.buds} />
          ) : (
            deviceAlert.connected &&
            deviceAlert.battery !== null && <DeviceBatteryRing level={deviceAlert.battery} />
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
