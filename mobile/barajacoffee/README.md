# Baraja Coffee Mobile

The app reads outlets and menus from the backend API and creates Midtrans Snap
payments through the unified order endpoint.

Set the API base URL when running or building the app:

```shell
flutter run --dart-define=API_BASE_URL=https://your-backend.example/api
```

`API_BASE_URL` may be either the server URL or a URL ending in `/api`. The
default is the API host currently used by the mobile login flow.
