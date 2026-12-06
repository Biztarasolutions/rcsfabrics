// Trigger Netlify Build - Proxies configured
import { getSupabase } from '@/lib/supabase';
import axios, { AxiosError } from 'axios';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api';
// Ensure API_URL ends with a slash
const normalizedBaseURL = API_URL.endsWith('/') ? API_URL : `${API_URL}/`;

const api = axios.create({
  baseURL: normalizedBaseURL,
  headers: { 'Content-Type': 'application/json' },
  // Render free tier spins down after idle and can take 30-60s to cold-start.
  // A short timeout makes the first request after idle fail (showing as zeros / "not found").
  timeout: 60000,
});

// Request interceptor — attach token (reads from localStorage.authToken with Zustand persist fallback)
api.interceptors.request.use((config) => {
  if (typeof window !== 'undefined') {
    let token = localStorage.getItem('authToken');
    if (!token) {
      try {
        const stored = JSON.parse(localStorage.getItem('rcs-auth') || '{}');
        token = stored?.state?.token || null;
        // Re-sync the separate key so future requests don't need the fallback
        if (token) localStorage.setItem('authToken', token);
      } catch {}
    }
    if (token) config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Response interceptor — normalize errors, auto-logout on 401
api.interceptors.response.use(
  (res) => res,
  (error: AxiosError<{ message?: string }>) => {
    // Timeout / no response — usually the server waking up from idle (Render free tier cold start)
    if (error.code === 'ECONNABORTED' || !error.response) {
      return Promise.reject(new Error('Server is waking up, please try again in a moment.'));
    }
    // Token expired or invalid — clear auth and redirect to login
    const status = error.response?.status;
    const msg = error.response?.data?.message || '';
    const isExpiredToken = status === 401 || (status === 403 && msg.toLowerCase().includes('token'));
    if (isExpiredToken && typeof window !== 'undefined') {
      localStorage.removeItem('authToken');
      localStorage.removeItem('rcs-auth');
      window.location.href = '/auth';
    }
    const message =
      error.response?.data?.message || error.message || 'Something went wrong';
    return Promise.reject(new Error(message));
  }
);

export const authApi = {
  login: (data: any) => api.post('auth/login', data),
  register: (data: any) => api.post('auth/register', data),
  sendOTP: (data: any) => api.post('auth/send-otp', data),
  verifyOTP: (data: any) => api.post('auth/verify-otp', data),
  sendLoginOTP: (data: any) => api.post('auth/login-otp/send', data),
  forgotPassword: (data: { identifier: string }) => api.post('auth/forgot-password', data),
  resetPassword: (data: { identifier: string; otp: string; newPassword: string }) => api.post('auth/reset-password', data),
  getProfile: () => api.get('auth/me'),
  updateProfile: (data: any) => api.put('users/profile', data),
};

export const cartApi = {
  list: () => api.get('cart'),
  setQuantity: (productId: string, quantity: number) =>
    api.put(`cart/product/${encodeURIComponent(productId)}`, { quantity }),
  clear: () => api.delete('cart'),
};

export const wishlistApi = {
  list: () => api.get('wishlist'),
  add: (productId: string) => api.post('wishlist', { productId }),
  remove: (productId: string) => api.delete(`wishlist/product/${encodeURIComponent(productId)}`),
};

export const userApi = {
  getAddresses: () => api.get('users/addresses'),
  addAddress: (data: any) => api.post('users/addresses', data),
  updateAddress: (id: string, data: any) => api.put(`users/addresses/${id}`, data),
  deleteAddress: (id: string) => api.delete(`users/addresses/${id}`),
  getMyReviews: () => api.get('users/reviews'),
};

export const productApi = {
  getAll: (params?: any) => api.get('products', { params }),
  getFeatured: () => api.get('products/featured'),
  getNewArrivals: () => api.get('products/new-arrivals'),
  getHomepageData: () => api.get('products/batch/homepage'),
  getBySlug: (slug: string) => api.get(`products/slug/${slug}`),
  getGroup: (styleCode: string) => api.get(`products/group/${styleCode}`),
  getRelated: (id: string, categoryId: string) => api.get(`products/related/${id}/${categoryId}`),
  search: (query: string) => api.get(`products/search?q=${query}`),
  submitReview: (productId: string, data: { rating: number; title?: string; comment?: string }) =>
    api.post(`products/${productId}/reviews`, data),
};

export const orderApi = {
  create: (data: any) => api.post('orders', data),
  verifyPayment: (id: string, data: any = {}) => api.post(`orders/${id}/verify`, data),
  /** New Cashfree payment session for an unpaid order */
  payOrder: (id: string) => api.post(`orders/${id}/pay`, {}),
  getUserOrders: (params?: any) => api.get('orders', { params }),
  getOrderById: (id: string) => api.get(`orders/${id}`),
  getById: (id: string) => api.get(`orders/${id}`),
  cancelOrder: (id: string) => api.post(`orders/${id}/cancel`),
  validateCoupon: (code: string, amount: number) => api.post('orders/validate-coupon', { code, amount }),
};

export const adminApi = {
  getStats: (params?: { status?: string }) => api.get('admin/dashboard/stats', { params }),
  getAdminProducts: (params?: any) => api.get('admin/products', { params }),
  createProductGroup: async (data: any) => {
    // Creating many colours can take a while: give it 3 minutes so a slow save isn't mistaken for a failure
    const res = await api.post('admin/products/group', data, { timeout: 180000 });
    return res.data;
  },
  createProduct: async (data: any) => {
    const res = await api.post('admin/products', data);
    return res.data;
  },
  updateProduct: (id: string, data: any) => api.put(`admin/products/${id}`, data),
  deleteProduct: (id: string) => api.delete(`admin/products/${id}`),
  deleteProductForever: (id: string) => api.delete(`admin/products/${id}/forever`),
  restoreProduct: (id: string) => api.post(`admin/products/${id}/restore`, {}),
  syncProduct: (id: string) => api.post(`admin/products/${id}/sync`, {}, { timeout: 120000 }),
  importFromDrive: () => api.post('admin/products/import-drive', {}, { timeout: 300000 }),
  setProductLive: (id: string, live: boolean) => api.put(`admin/products/${id}/live`, { live }),
  syncAllProducts: () => api.post('admin/products/sync-all', {}, { timeout: 300000 }),
  getOrders: (params?: any) => api.get('admin/orders', { params }),
  getCancelledOrders: (params?: any) => api.get('admin/orders/cancelled', { params }),
  updateOrderStatus: (id: string, status: string) => api.put(`admin/orders/${id}`, { status }),
  emailOrderToTeam: (id: string) => api.post(`admin/orders/${id}/email-team`, {}),
  setOrderTracking: (id: string, trackingNumber: string) => api.put(`admin/orders/${id}`, { trackingNumber }),
  getCustomers: (params?: any) => api.get('admin/customers', { params }),
  getMyRole: () => api.get('admin/me'),
  getProductPhotos: (id: string) => api.get(`admin/products/${id}/photos`),
  previewProduct: (slug: string) => api.get(`admin/products/preview/${slug}`),
  getHistory: (params?: { page?: number; limit?: number; entity?: string; q?: string; from?: string; to?: string }) => api.get('admin/history', { params }),
  setUserRole: (id: string, role: 'ADMIN' | 'EMPLOYEE' | 'CUSTOMER') => api.patch(`admin/users/${id}/role`, { role }),
  getCustomerDetail: (id: string) => api.get(`admin/customers/${id}`),
  getCoupons: () => api.get('admin/coupons'),
  createCoupon: (data: any) => api.post('admin/coupons', data),
  updateCoupon: (id: string, data: any) => api.patch(`admin/coupons/${id}`, data),
  deleteCoupon: (id: string) => api.delete(`admin/coupons/${id}`),
  getCategories: () => api.get('admin/categories'),
  createCategory: (data: any) => api.post('admin/categories', data),
  updateCategory: (id: string, data: any) => api.put(`admin/categories/${id}`, data),
  deleteCategory: (id: string) => api.delete(`admin/categories/${id}`),
  getInventory: (params?: { lowStock?: boolean }) => api.get('admin/inventory', { params }),
  adjustStock: (id: string, adjustment: number, reason?: string) =>
    api.patch(`admin/products/${id}/stock`, { adjustment, reason }),
  getBanners: () => api.get('admin/banners'),
  createBanner: (data: any) => api.post('admin/banners', data),
  updateBanner: (id: string, data: any) => api.put(`admin/banners/${id}`, data),
  deleteBanner: (id: string) => api.delete(`admin/banners/${id}`),
  getSettings: () => api.get('admin/settings'),
  updateSetting: (key: string, value: string) => api.put(`admin/settings/${key}`, { value }),
  getAnalytics: (params?: { from?: string; to?: string; status?: string }) => api.get('admin/analytics', { params }),
};

export const publicApi = {
  getSettings: () => api.get('settings'),
  sendEnquiry: (data: Record<string, unknown> & { type: 'contact' | 'bulk' | 'newsletter' }) => api.post('enquiries', data),
};

// Upload an image from a URL (e.g., Google Drive share link) to Supabase storage and return its public URL.
export const uploadCategoryImage = async (fileUrl: string): Promise<string> => {
  // Support Google Drive share links
  let downloadUrl = fileUrl;
  const driveRegex = /(?:https?:\/\/)?(?:drive\.google\.com\/file\/d\/|drive\.google\.com\/open\?id=)([^\/\?]+)/;
  const match = fileUrl.match(driveRegex);
  if (match && match[1]) {
    const fileId = match[1];
    downloadUrl = `https://drive.google.com/uc?export=download&id=${fileId}`;
  }

  // Fetch the image binary.
  const response = await fetch(downloadUrl);
  if (!response.ok) {
    throw new Error('Failed to fetch image from the provided URL');
  }
  const blob = await response.blob();
  // Generate a unique filename.
  const filename = `${Date.now()}-${Math.random().toString(36).substring(2)}.${blob.type.split('/')[1] || 'jpg'}`;

  const { data, error } = await getSupabase().storage
    .from('category-images')
    .upload(filename, blob, {
      contentType: blob.type || 'image/jpeg',
      upsert: true,
    });

  if (error) {
    console.error('[Supabase] Upload error:', error);
    throw new Error(`Supabase upload failed: ${error.message}`);
  }

  const { data: publicUrlData } = getSupabase().storage.from('category-images').getPublicUrl(data.path);
  const publicUrl = publicUrlData.publicUrl;
  return publicUrl;
};
export const uploadBannerImage = async (file: File): Promise<string> => {
  const ext = file.name.split('.').pop() || 'jpg';
  const filename = `${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
  const { data, error } = await getSupabase().storage.from('banners').upload(filename, file, {
    contentType: file.type || 'image/jpeg',
    upsert: true,
  });
  if (error) throw new Error(`Upload failed: ${error.message}`);
  const { data: pub } = getSupabase().storage.from('banners').getPublicUrl(data.path);
  return pub.publicUrl;
};

export default api;
