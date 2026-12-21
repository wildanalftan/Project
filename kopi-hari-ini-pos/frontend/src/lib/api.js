import axios from 'axios'

const api = axios.create({
  baseURL: '/api',
  headers: {
    'Accept': 'application/json',
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
  },
  withCredentials: false,
})

// Inject token on every request
api.interceptors.request.use((config) => {
  let token = localStorage.getItem('khi_token')
  if (!token) {
    try {
      const persisted = JSON.parse(localStorage.getItem('khi-auth') || '{}')
      token = persisted?.state?.token || null
    } catch {}
  }
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

// Handle 401 -> force logout and clear persisted auth
api.interceptors.response.use(
  (res) => res,
  (err) => {
    if (err.response?.status === 401) {
      localStorage.removeItem('khi_token')
      localStorage.removeItem('khi_user')
      localStorage.removeItem('khi-auth')
      if (window.location.pathname !== '/login') {
        window.location.href = '/login'
      }
    }
    return Promise.reject(err)
  }
)

export default api
