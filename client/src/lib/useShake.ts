import { useCallback, useEffect, useRef, useState } from 'react';

interface DeviceMotionEventWithPermission extends DeviceMotionEvent {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

export type ShakePermissionState = 'unsupported' | 'prompt' | 'granted' | 'denied';

interface UseShakeOptions {
  enabled: boolean;
  onShake: () => void;
  threshold?: number;
  cooldownMs?: number;
}

/**
 * Hook per rilevare lo "shake" (scuotimento) dello smartphone tramite DeviceMotionEvent,
 * con gestione esplicita di DeviceMotionEvent.requestPermission() per iOS 13+ e fallback sicuro.
 */
export function useShakeToRoll({
  enabled,
  onShake,
  threshold = 15.5,
  cooldownMs = 1400,
}: UseShakeOptions) {
  const onShakeRef = useRef(onShake);
  onShakeRef.current = onShake;

  const [permission, setPermission] = useState<ShakePermissionState>(() => {
    if (typeof window === 'undefined' || !('DeviceMotionEvent' in window)) {
      return 'unsupported';
    }
    const dme = DeviceMotionEvent as unknown as DeviceMotionEventWithPermission;
    if (typeof dme.requestPermission === 'function') {
      return 'prompt';
    }
    return 'granted';
  });

  const requestPermission = useCallback(async () => {
    if (typeof window === 'undefined' || !('DeviceMotionEvent' in window)) {
      setPermission('unsupported');
      return false;
    }
    const dme = DeviceMotionEvent as unknown as DeviceMotionEventWithPermission;
    if (typeof dme.requestPermission === 'function') {
      try {
        const res = await dme.requestPermission();
        setPermission(res === 'granted' ? 'granted' : 'denied');
        return res === 'granted';
      } catch {
        setPermission('denied');
        return false;
      }
    }
    setPermission('granted');
    return true;
  }, []);

  useEffect(() => {
    if (!enabled || permission !== 'granted') return;

    let lastX: number | null = null;
    let lastY: number | null = null;
    let lastZ: number | null = null;
    let lastSampleTime = 0;
    let lastTriggerTime = 0;

    const handleMotion = (event: DeviceMotionEvent) => {
      const acc = event.accelerationIncludingGravity || event.acceleration;
      if (!acc) return;
      const x = acc.x ?? 0;
      const y = acc.y ?? 0;
      const z = acc.z ?? 0;

      const now = Date.now();
      if (now - lastSampleTime < 60) return;

      if (lastX !== null && lastY !== null && lastZ !== null) {
        const delta = Math.hypot(x - lastX, y - lastY, z - lastZ);
        if (delta > threshold && now - lastTriggerTime > cooldownMs) {
          lastTriggerTime = now;
          try {
            navigator.vibrate?.(45);
          } catch {
            // ignore vibration errors
          }
          onShakeRef.current();
        }
      }

      lastX = x;
      lastY = y;
      lastZ = z;
      lastSampleTime = now;
    };

    window.addEventListener('devicemotion', handleMotion, { passive: true });
    return () => {
      window.removeEventListener('devicemotion', handleMotion);
    };
  }, [enabled, permission, threshold, cooldownMs]);

  return {
    shakeSupported: permission !== 'unsupported',
    shakePermission: permission,
    requestShakePermission: requestPermission,
  };
}
