// HybridGuard Main-World Hardware Sensor & Anti-Snooping Firewall
// Executes synchronously in MAIN world at document_start (all_frames: true) before any page scripts.

(() => {
  const currentHref = (window.location.href || "").toLowerCase();
  if (
    currentHref.includes("google.com/search") ||
    currentHref.includes("localhost:3000") ||
    currentHref.includes("127.0.0.1:3000") ||
    currentHref.includes("test-serp.html")
  ) {
    return;
  }

  const win = window as Window & { __hg_main_firewall_installed?: boolean };
  if (win.__hg_main_firewall_installed) return;
  win.__hg_main_firewall_installed = true;

  interface ShieldState {
    blockCameraMic: boolean;
    blockLocation: boolean;
    blockClipboard: boolean;
    blockNotifications: boolean;
    warnCookies: boolean;
  }

  const shieldState: ShieldState = {
    blockCameraMic: true,
    blockLocation: true,
    blockClipboard: true,
    blockNotifications: true,
    warnCookies: true
  };

  const allowedOnce = new Set<string>();

  function notifyBlocked(sensor: string, sensorType: string): void {
    const message = {
      source: "HYBRIDGUARD_MAIN",
      type: "SENSOR_BLOCKED",
      sensor,
      sensorType,
      url: window.location.href
    };
    try {
      window.postMessage(message, "*");
      if (window.top && window.top !== window) {
        window.top.postMessage(message, "*");
      }
    } catch {
      // Ignore cross-origin postMessage restrictions
    }
  }

  function isCameraMicAllowedOnce(): boolean {
    return (
      allowedOnce.has("camera_mic") ||
      allowedOnce.has("camera") ||
      allowedOnce.has("microphone")
    );
  }

  function lockProperty(target: unknown, prop: string, value: unknown): void {
    if (!target || (typeof target !== "object" && typeof target !== "function")) return;
    try {
      Object.defineProperty(target, prop, {
        value,
        writable: false,
        configurable: false,
        enumerable: true
      });
    } catch {
      try {
        (target as Record<string, unknown>)[prop] = value;
      } catch {
        // Property is non-configurable and non-writable
      }
    }
  }

  // Listen for live state updates & Allow Once overrides from ISOLATED world
  window.addEventListener("message", (event: MessageEvent) => {
    const data = event.data;
    if (!data || data.source !== "HYBRIDGUARD_ISOLATED") return;

    if (data.type === "SYNC_SHIELD_STATE" && data.state && typeof data.state === "object") {
      Object.assign(shieldState, data.state);
    } else if (data.type === "ALLOW_ONCE" && data.sensorType) {
      allowedOnce.add(String(data.sensorType));
    }
  });

  // 1. Lock navigator.mediaDevices.getUserMedia (+ MediaDevices.prototype) & legacy getUserMedia
  const createCameraMicDeniedError = () =>
    new DOMException("Permission denied by HybridGuard Shield", "NotAllowedError");

  if (navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === "function") {
    const origGetUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    const wrappedGetUserMedia = function (constraints?: MediaStreamConstraints): Promise<MediaStream> {
      if (shieldState.blockCameraMic && !isCameraMicAllowedOnce()) {
        notifyBlocked("Camera / Microphone", "camera_mic");
        return Promise.reject(createCameraMicDeniedError());
      }
      return origGetUserMedia(constraints);
    };
    lockProperty(navigator.mediaDevices, "getUserMedia", wrappedGetUserMedia);
  }

  if (typeof MediaDevices !== "undefined" && MediaDevices.prototype && typeof MediaDevices.prototype.getUserMedia === "function") {
    const origProtoGetUserMedia = MediaDevices.prototype.getUserMedia;
    const wrappedProtoGetUserMedia = function (
      this: MediaDevices,
      constraints?: MediaStreamConstraints
    ): Promise<MediaStream> {
      if (shieldState.blockCameraMic && !isCameraMicAllowedOnce()) {
        notifyBlocked("Camera / Microphone", "camera_mic");
        return Promise.reject(createCameraMicDeniedError());
      }
      return origProtoGetUserMedia.call(this, constraints);
    };
    lockProperty(MediaDevices.prototype, "getUserMedia", wrappedProtoGetUserMedia);
  }

  const legacyMediaProps = ["getUserMedia", "webkitGetUserMedia", "mozGetUserMedia"] as const;
  for (const prop of legacyMediaProps) {
    const navAny = navigator as unknown as Record<string, unknown>;
    if (typeof navAny[prop] === "function") {
      const origLegacy = (navAny[prop] as Function).bind(navigator);
      const wrappedLegacy = function (
        constraints: unknown,
        successCallback?: (stream: MediaStream) => void,
        errorCallback?: (err: DOMException) => void
      ): void {
        if (shieldState.blockCameraMic && !isCameraMicAllowedOnce()) {
          notifyBlocked("Camera / Microphone", "camera_mic");
          if (typeof errorCallback === "function") {
            setTimeout(() => errorCallback(createCameraMicDeniedError()), 0);
          }
          return;
        }
        origLegacy(constraints, successCallback, errorCallback);
      };
      lockProperty(navigator, prop, wrappedLegacy);
    }

    if (typeof Navigator !== "undefined" && Navigator.prototype) {
      const protoAny = Navigator.prototype as unknown as Record<string, unknown>;
      if (typeof protoAny[prop] === "function") {
        const origProtoLegacy = protoAny[prop] as Function;
        const wrappedProtoLegacy = function (
          this: Navigator,
          constraints: unknown,
          successCallback?: (stream: MediaStream) => void,
          errorCallback?: (err: DOMException) => void
        ): void {
          if (shieldState.blockCameraMic && !isCameraMicAllowedOnce()) {
            notifyBlocked("Camera / Microphone", "camera_mic");
            if (typeof errorCallback === "function") {
              setTimeout(() => errorCallback(createCameraMicDeniedError()), 0);
            }
            return;
          }
          origProtoLegacy.call(this, constraints, successCallback, errorCallback);
        };
        lockProperty(Navigator.prototype, prop, wrappedProtoLegacy);
      }
    }
  }

  // 2. Lock navigator.geolocation.getCurrentPosition & watchPosition
  const makeGeoDeniedError = (): GeolocationPositionError =>
    ({
      code: 1,
      message: "Permission denied by HybridGuard Shield",
      PERMISSION_DENIED: 1,
      POSITION_UNAVAILABLE: 2,
      TIMEOUT: 3
    }) as GeolocationPositionError;

  if (navigator.geolocation) {
    if (typeof navigator.geolocation.getCurrentPosition === "function") {
      const origGetCurrentPosition = navigator.geolocation.getCurrentPosition.bind(navigator.geolocation);
      const wrappedGetCurrentPosition = function (
        successCallback: PositionCallback,
        errorCallback?: PositionErrorCallback | null,
        options?: PositionOptions
      ): void {
        if (shieldState.blockLocation && !allowedOnce.has("location")) {
          notifyBlocked("GPS Location", "location");
          if (typeof errorCallback === "function") {
            setTimeout(() => errorCallback(makeGeoDeniedError()), 0);
          }
          return;
        }
        origGetCurrentPosition(successCallback, errorCallback, options);
      };
      lockProperty(navigator.geolocation, "getCurrentPosition", wrappedGetCurrentPosition);
    }

    if (typeof navigator.geolocation.watchPosition === "function") {
      const origWatchPosition = navigator.geolocation.watchPosition.bind(navigator.geolocation);
      const wrappedWatchPosition = function (
        successCallback: PositionCallback,
        errorCallback?: PositionErrorCallback | null,
        options?: PositionOptions
      ): number {
        if (shieldState.blockLocation && !allowedOnce.has("location")) {
          notifyBlocked("GPS Location", "location");
          if (typeof errorCallback === "function") {
            setTimeout(() => errorCallback(makeGeoDeniedError()), 0);
          }
          return -1;
        }
        return origWatchPosition(successCallback, errorCallback, options);
      };
      lockProperty(navigator.geolocation, "watchPosition", wrappedWatchPosition);
    }
  }

  if (typeof Geolocation !== "undefined" && Geolocation.prototype) {
    if (typeof Geolocation.prototype.getCurrentPosition === "function") {
      const origProtoGetPos = Geolocation.prototype.getCurrentPosition;
      lockProperty(Geolocation.prototype, "getCurrentPosition", function (
        this: Geolocation,
        successCallback: PositionCallback,
        errorCallback?: PositionErrorCallback | null,
        options?: PositionOptions
      ): void {
        if (shieldState.blockLocation && !allowedOnce.has("location")) {
          notifyBlocked("GPS Location", "location");
          if (typeof errorCallback === "function") {
            setTimeout(() => errorCallback(makeGeoDeniedError()), 0);
          }
          return;
        }
        origProtoGetPos.call(this, successCallback, errorCallback, options);
      });
    }

    if (typeof Geolocation.prototype.watchPosition === "function") {
      const origProtoWatchPos = Geolocation.prototype.watchPosition;
      lockProperty(Geolocation.prototype, "watchPosition", function (
        this: Geolocation,
        successCallback: PositionCallback,
        errorCallback?: PositionErrorCallback | null,
        options?: PositionOptions
      ): number {
        if (shieldState.blockLocation && !allowedOnce.has("location")) {
          notifyBlocked("GPS Location", "location");
          if (typeof errorCallback === "function") {
            setTimeout(() => errorCallback(makeGeoDeniedError()), 0);
          }
          return -1;
        }
        return origProtoWatchPos.call(this, successCallback, errorCallback, options);
      });
    }
  }

  // 3. Lock navigator.clipboard.readText & read
  if (navigator.clipboard) {
    if (typeof navigator.clipboard.readText === "function") {
      const origReadText = navigator.clipboard.readText.bind(navigator.clipboard);
      lockProperty(navigator.clipboard, "readText", function (): Promise<string> {
        if (shieldState.blockClipboard && !allowedOnce.has("clipboard")) {
          notifyBlocked("Clipboard", "clipboard");
          return Promise.reject(
            new DOMException("Permission denied by HybridGuard Shield", "NotAllowedError")
          );
        }
        return origReadText();
      });
    }

    if (typeof navigator.clipboard.read === "function") {
      const origRead = navigator.clipboard.read.bind(navigator.clipboard);
      lockProperty(navigator.clipboard, "read", function (): Promise<ClipboardItems> {
        if (shieldState.blockClipboard && !allowedOnce.has("clipboard")) {
          notifyBlocked("Clipboard", "clipboard");
          return Promise.reject(
            new DOMException("Permission denied by HybridGuard Shield", "NotAllowedError")
          );
        }
        return origRead();
      });
    }
  }

  if (typeof Clipboard !== "undefined" && Clipboard.prototype) {
    if (typeof Clipboard.prototype.readText === "function") {
      const origProtoReadText = Clipboard.prototype.readText;
      lockProperty(Clipboard.prototype, "readText", function (this: Clipboard): Promise<string> {
        if (shieldState.blockClipboard && !allowedOnce.has("clipboard")) {
          notifyBlocked("Clipboard", "clipboard");
          return Promise.reject(
            new DOMException("Permission denied by HybridGuard Shield", "NotAllowedError")
          );
        }
        return origProtoReadText.call(this);
      });
    }

    if (typeof Clipboard.prototype.read === "function") {
      const origProtoRead = Clipboard.prototype.read;
      lockProperty(Clipboard.prototype, "read", function (this: Clipboard): Promise<ClipboardItems> {
        if (shieldState.blockClipboard && !allowedOnce.has("clipboard")) {
          notifyBlocked("Clipboard", "clipboard");
          return Promise.reject(
            new DOMException("Permission denied by HybridGuard Shield", "NotAllowedError")
          );
        }
        return origProtoRead.call(this);
      });
    }
  }

  // 4. Lock Notification.requestPermission
  if (typeof window.Notification !== "undefined" && typeof window.Notification.requestPermission === "function") {
    const origRequestPermission = window.Notification.requestPermission.bind(window.Notification);
    lockProperty(window.Notification, "requestPermission", function (
      deprecatedCallback?: NotificationPermissionCallback
    ): Promise<NotificationPermission> {
      if (shieldState.blockNotifications !== false && !allowedOnce.has("notification")) {
        notifyBlocked("Push Notifications", "notification");
        if (typeof deprecatedCallback === "function") {
          try {
            deprecatedCallback("denied");
          } catch {
            // ignore
          }
        }
        return Promise.resolve("denied");
      }
      return origRequestPermission(deprecatedCallback);
    });
  }
})();
