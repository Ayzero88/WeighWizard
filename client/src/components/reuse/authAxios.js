import axios from "axios";

// Runs once at startup (imported by App.js). Puts the saved login token on every
// request, and sends the user back to the login screen when the token expires.
// Match the login route exactly: /users/logins (login history) also contains
// "/users/login", and a loose check there silently drops the token.
const isLoginRequest = (url) => {
    if (!url) return false;
    try {
        return new URL(url, window.location.origin).pathname.endsWith("/users/login");
    } catch {
        return url.split("?")[0].endsWith("/users/login");
    }
};

axios.interceptors.request.use((config) => {
    if (!isLoginRequest(config.url)) {
        const token = localStorage.getItem("wt");
        if (token) {
            config.headers.Authorization = `Bearer ${token}`;
        }
    }
    return config;
});

axios.interceptors.response.use(
    (response) => response,
    (error) => {
        if (error.response?.status === 401 && !isLoginRequest(error.config?.url)) {
            localStorage.removeItem("up");
            localStorage.removeItem("wt");
            window.location.reload();
        }
        return Promise.reject(error);
    }
);

export default axios;
