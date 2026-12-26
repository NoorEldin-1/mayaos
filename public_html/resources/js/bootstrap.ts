import axios from 'axios';
import { router } from '@inertiajs/react';
import Echo from 'laravel-echo';
import Pusher from 'pusher-js';

declare global {
    interface Window {
        axios: typeof axios;
        Pusher: typeof Pusher;
        Echo: Echo<'reverb'>;
    }
}

window.axios = axios;

// Send cookies (XSRF, session) with every request
axios.defaults.withCredentials = true;
axios.defaults.withXSRFToken   = true;
axios.defaults.headers.common['X-Requested-With'] = 'XMLHttpRequest';

// CSRF is handled entirely by the XSRF-TOKEN cookie (withXSRFToken above),
// which is re-read on every request — never pin a token into a static header,
// or it goes stale when login/logout regenerates the session token.

axios.interceptors.response.use(undefined, (error) => {
    if (error.response?.status === 401) {
        router.visit('/login');
    }
    return Promise.reject(error);
});

window.Pusher = Pusher;

const env = (import.meta as any).env ?? {};
const reverbKey = env.VITE_REVERB_APP_KEY;
if (reverbKey) {
    window.Echo = new Echo({
        broadcaster: 'reverb',
        key:         reverbKey,
        wsHost:      env.VITE_REVERB_HOST  ?? 'localhost',
        wsPort:      Number(env.VITE_REVERB_PORT ?? 8080),
        wssPort:     Number(env.VITE_REVERB_PORT ?? 8080),
        forceTLS:    (env.VITE_REVERB_SCHEME ?? 'http') === 'https',
        enabledTransports: ['ws', 'wss'],
        authEndpoint: '/broadcasting/auth',
    });
}

export default axios;
