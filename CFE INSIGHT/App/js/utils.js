/**
 * ============================================
 * AUTENTICACIÓN - FETCH CON JWT AUTOMÁTICO
 * ============================================
 * Función global para hacer fetch con autenticación automática.
 * Incluye el token JWT de Supabase en todas las llamadas.
 */

/**
 * Obtiene los headers de autenticación incluyendo el token JWT
 * @param {Object} additionalHeaders - Headers adicionales a incluir
 * @param {boolean} isFormData - Si el body es FormData (no poner Content-Type)
 * @returns {Promise<Object>} Headers con Authorization
 */
window.getAuthHeaders = async function (additionalHeaders = {}, isFormData = false) {
    const headers = {
        ...additionalHeaders
    };

    // Solo poner Content-Type si NO es FormData
    // FormData necesita que el navegador genere el boundary automáticamente
    if (!isFormData && !headers['Content-Type']) {
        headers['Content-Type'] = 'application/json';
    }

    try {
        // Obtener sesión de Supabase
        let session = null;

        if (typeof window.getSessionSilent === 'function') {
            session = await window.getSessionSilent();
        } else if (typeof window.getSupabaseSession === 'function') {
            const { data } = await window.getSupabaseSession();
            session = data?.session;
        }

        if (session?.access_token) {
            headers['Authorization'] = `Bearer ${session.access_token}`;
        } else {
            console.warn('⚠️ getAuthHeaders: No hay token de sesión disponible');
        }
    } catch (error) {
        console.error('❌ Error obteniendo token de autenticación:', error);
    }

    return headers;
};

/**
 * Wrapper de fetch con autenticación automática
 * Usa esta función en lugar de fetch() para llamadas a la API
 * Detecta automáticamente si el body es FormData
 * @param {string} url - URL del endpoint
 * @param {Object} options - Opciones de fetch
 * @returns {Promise<Response>} Respuesta del fetch
 */
window.authenticatedFetch = async function (url, options = {}) {
    // Detectar si el body es FormData
    const isFormData = options.body instanceof FormData;

    const authHeaders = await window.getAuthHeaders(options.headers || {}, isFormData);

    return fetch(url, {
        ...options,
        headers: authHeaders
    });
};

// Alias corto para compatibilidad
window.authFetch = window.authenticatedFetch;

/**
 * ============================================
 * UI STUB FUNCTIONS - GLOBAL & DEFENSIVE
 * ============================================
 * Estas funciones siempre están disponibles como stubs globales.
 * Nunca rompen el flujo de la aplicación.
 */

// Stub global: showLoading - mostrar indicador de carga
window.showLoading = window.showLoading || function (show = true) {
    try {
        if (show) {
            console.log('⏳ Loading...');
            loadingCount++;
            const overlay = createLoadingOverlay();
            if (!overlay.parentElement) {
                document.body.appendChild(overlay);
            }
            overlay.style.display = 'flex';
        } else {
            console.log('✅ Loading complete');
            loadingCount = Math.max(0, loadingCount - 1);
            if (loadingCount === 0 && loadingOverlay) {
                loadingOverlay.style.display = 'none';
            }
        }
    } catch (err) {
        console.error('Error in showLoading stub:', err);
    }
};

// Alias para mantener compatibilidad
window.hideLoading = function () {
    window.showLoading(false);
};

// Utility functions for input validation and sanitization

// Validate email using regex
function validateEmail(email) {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(email);
}

// Validate phone number (basic: digits, spaces, dashes, parentheses, +)
function validatePhone(phone) {
    const phoneRegex = /^[\+]?[\d\s\-\(\)]+$/;
    return phoneRegex.test(phone) && phone.replace(/[^\d]/g, '').length >= 7;
}

// Validate required field (not empty after trim)
function validateRequired(value) {
    return value.trim() !== '';
}

// Sanitize string to prevent XSS (escape HTML entities)
function sanitizeInput(input) {
    if (typeof input !== 'string') return input;
    return input.replace(/[&<>"']/g, function (match) {
        const entityMap = {
            '&': '&amp;',
            '<': '<',
            '>': '>',
            '"': '"',
            "'": '&#39;'
        };
        return entityMap[match];
    });
}

// Check if UI session data exists (auth source of truth is Supabase)
function isSessionExpired() {
    return !sessionStorage.getItem('userUI');
}

// Get UI session data (name/role). Auth is managed by Supabase tokens.
function getCurrentSession() {
    const sessionStr = sessionStorage.getItem('userUI');
    if (!sessionStr) return null;
    try {
        return JSON.parse(sessionStr);
    } catch (e) {
        console.error('Error parsing session:', e);
        return null;
    }
}

// Set UI session data (name/role). Do not store Supabase tokens here.
function setSessionWithExpiry(userData) {
    sessionStorage.setItem('userUI', JSON.stringify(userData));
    window.appSession = userData;
    const roleAttr = String(userData?.role || userData?.rol || '').trim().toLowerCase().replace(/\s+/g, '_');
    if (roleAttr) {
        document.documentElement.setAttribute('data-user-role', roleAttr);
        window.__userUIRole = roleAttr;
    }
}
// Validate strong password (min 8 chars, uppercase, lowercase, number, special char)
function validateStrongPassword(password) {
    if (!password || password.length < 8) {
        return { valid: false, message: 'La contraseña debe tener al menos 8 caracteres.' };
    }
    if (!/[A-Z]/.test(password)) {
        return { valid: false, message: 'La contraseña debe contener al menos una letra mayúscula.' };
    }
    if (!/[a-z]/.test(password)) {
        return { valid: false, message: 'La contraseña debe contener al menos una letra minúscula.' };
    }
    if (!/\d/.test(password)) {
        return { valid: false, message: 'La contraseña debe contener al menos un número.' };
    }
    if (!/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(password)) {
        return { valid: false, message: 'La contraseña debe contener al menos un símbolo especial.' };
    }
    return { valid: true, message: '' };
}

// Check if account is blocked
function isAccountBlocked(username) {
    const blockKey = `loginBlock_${username}`;
    const blockData = localStorage.getItem(blockKey);
    if (!blockData) return false;
    try {
        const { blockedUntil } = JSON.parse(blockData);
        return new Date().getTime() < blockedUntil;
    } catch (e) {
        return false;
    }
}

// Block account for 5 minutes after 5 failed attempts
function blockAccount(username) {
    const blockKey = `loginBlock_${username}`;
    const blockedUntil = new Date().getTime() + (5 * 60 * 1000); // 5 minutes
    localStorage.setItem(blockKey, JSON.stringify({ blockedUntil, attempts: 5 }));
}

// Unblock account (reset attempts and remove block)
function unblockAccount(username) {
    const attemptsKey = `loginAttempts_${username}`;
    const blockKey = `loginBlock_${username}`;
    localStorage.removeItem(attemptsKey);
    localStorage.removeItem(blockKey);
}

// Increment failed attempts for username
function incrementFailedAttempts(username) {
    const attemptsKey = `loginAttempts_${username}`;
    let attempts = parseInt(localStorage.getItem(attemptsKey) || '0');
    attempts++;
    localStorage.setItem(attemptsKey, attempts.toString());
    if (attempts >= 5) {
        blockAccount(username);
    }
    return attempts;
}

// Reset failed attempts on successful login
function resetFailedAttempts(username) {
    const attemptsKey = `loginAttempts_${username}`;
    localStorage.removeItem(attemptsKey);
}

// Advanced input sanitization to prevent XSS
function sanitizeInputAdvanced(input) {
    if (typeof input !== 'string') return input;
    // Escape HTML entities
    let sanitized = input.replace(/[&<>"'/]/g, function (match) {
        const entityMap = {
            '&': '&amp;',
            '<': '<',
            '>': '>',
            '"': '"',
            "'": '&#x27;',
            '/': '&#x2F;'
        };
        return entityMap[match];
    });
    // Remove script tags and event handlers
    sanitized = sanitized.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '');
    sanitized = sanitized.replace(/on\w+="[^"]*"/gi, '');
    sanitized = sanitized.replace(/on\w+='[^']*'/gi, '');
    return sanitized;
}

// Validate password strength with real-time feedback
function validatePasswordStrength(password) {
    const result = validateStrongPassword(password);
    if (result.valid) {
        return { valid: true, message: 'Contraseña segura', color: 'green' };
    } else {
        return { valid: false, message: result.message, color: 'red' };
    }
}

// Real-time form validation
function setupFormValidation(formId, validationRules) {
    const form = document.getElementById(formId);
    if (!form) return;

    const inputs = form.querySelectorAll('input, select, textarea');
    inputs.forEach(input => {
        input.addEventListener('blur', function () {
            validateField(this, validationRules);
        });
        input.addEventListener('input', function () {
            clearFieldError(this);
        });
    });
}

// Validate individual field
function validateField(field, rules) {
    const fieldName = field.name || field.id;
    const rule = rules[fieldName];
    if (!rule) return true;

    let isValid = true;
    let message = '';

    // Required validation
    if (rule.required && !validateRequired(field.value)) {
        isValid = false;
        message = rule.requiredMessage || 'Este campo es obligatorio.';
    }
    // Email validation
    else if (rule.email && !validateEmail(field.value)) {
        isValid = false;
        message = rule.emailMessage || 'Correo electrónico no válido.';
    }
    // Phone validation
    else if (rule.phone && !validatePhone(field.value)) {
        isValid = false;
        message = rule.phoneMessage || 'Teléfono no válido.';
    }
    // Password strength
    else if (rule.password && !validateStrongPassword(field.value).valid) {
        isValid = false;
        message = validateStrongPassword(field.value).message;
    }
    // Custom regex
    else if (rule.pattern && !rule.pattern.test(field.value)) {
        isValid = false;
        message = rule.patternMessage || 'Formato no válido.';
    }

    if (!isValid) {
        showFieldError(field, message);
    } else {
        clearFieldError(field);
    }

    return isValid;
}

// Show field error
function showFieldError(field, message) {
    field.classList.add('is-invalid');
    field.classList.remove('is-valid');

    let errorElement = field.parentNode.querySelector('.invalid-feedback');
    if (!errorElement) {
        errorElement = document.createElement('div');
        errorElement.className = 'invalid-feedback';
        field.parentNode.appendChild(errorElement);
    }
    errorElement.textContent = message;
}

// Clear field error
function clearFieldError(field) {
    field.classList.remove('is-invalid');
    field.classList.add('is-valid');

    const errorElement = field.parentNode.querySelector('.invalid-feedback');
    if (errorElement) {
        errorElement.remove();
    }
}

// Function to log actions - escribe en la tabla records vía API
function logAction(username, action, entity, commitment, timestamp) {
    try {
        if (window.API && typeof window.API.logAction === 'function') {
            window.API.logAction(username, action, entity, commitment, timestamp);
        }
    } catch (e) {
        console.warn('⚠️ logAction: no se pudo registrar la acción', e);
    }
}

// ===== FUNCIONES DE IA PARA CFE INSIGHT =====

// Función para llamar a APIs de IA de manera unificada a través del proxy seguro
async function callAI(prompt, context = 'soporte', provider = 'openai', options = {}) {
    try {
        // Validar configuración del proxy
        if (!validateAIConfig()) {
            throw new Error('Configuración de IA no válida - proxy no disponible');
        }

        const maxTokens = options.maxTokens || AI_CONFIG.maxTokens;
        const temperature = options.temperature || AI_CONFIG.temperature;

        // Llamar al proxy backend (usa authenticatedFetch que está en este mismo archivo)
        const response = await window.authenticatedFetch(`${AI_CONFIG.proxy.baseUrl}/call`, {
            method: 'POST',
            body: JSON.stringify({
                prompt,
                context,
                provider,
                options: { maxTokens, temperature }
            })
        });

        if (!response.ok) {
            const errorData = await response.json().catch(() => ({ error: 'Error desconocido' }));
            throw new Error(`Error del proxy: ${response.status} - ${errorData.error || response.statusText}`);
        }

        const data = await response.json();

        // Log de la interacción con IA (cliente-side)
        console.log(`IA call completada - Context: ${context}, Prompt length: ${prompt.length}`);

        return data.response;
    } catch (error) {
        console.error('Error al llamar a IA:', error);

        // Mejor manejo de errores con más detalle
        if (error.name === 'TypeError' && error.message.includes('fetch')) {
            return 'Error de conexión: No se pudo conectar al servidor de IA. Verifica tu conexión a internet.';
        } else if (error.message.includes('proxy')) {
            return 'Error del servidor: El servicio de IA no está disponible temporalmente. Intenta de nuevo más tarde.';
        } else {
            return 'Lo siento, hubo un error al procesar tu consulta con la IA. Por favor, intenta de nuevo más tarde.';
        }
    }
}

// Función específica para OpenAI
async function callOpenAI(prompt, systemPrompt, config, maxTokens, temperature) {
    const response = await fetch(`${config.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${config.apiKey}`
        },
        body: JSON.stringify({
            model: config.models.chat,
            messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: prompt }
            ],
            max_tokens: maxTokens,
            temperature: temperature
        })
    });

    if (!response.ok) {
        throw new Error(`Error de OpenAI: ${response.status} ${response.statusText}`);
    }

    const data = await response.json();
    return data.choices[0].message.content.trim();
}

// Función específica para Gemini (placeholder - implementar cuando se tenga la API)
async function callGemini(prompt, systemPrompt, config, maxTokens, temperature) {
    // Implementación pendiente - requiere API key real
    throw new Error('Gemini no implementado aún');
}

// Función específica para Claude (placeholder - implementar cuando se tenga la API)
async function callClaude(prompt, systemPrompt, config, maxTokens, temperature) {
    // Implementación pendiente - requiere API key real
    throw new Error('Claude no implementado aún');
}

// Función para analizar logs con IA a través del proxy
async function analyzeLogsWithAI(logs, analysisType = 'general') {
    try {
        if (!validateAIConfig()) {
            return 'Servicio de IA no disponible.';
        }

        const response = await window.authenticatedFetch(`${AI_CONFIG.proxy.baseUrl}/analyze-logs`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ logs, analysisType })
        });

        if (!response.ok) {
            throw new Error(`Error del servidor: ${response.status}`);
        }

        const data = await response.json();
        return data.response;
    } catch (error) {
        console.error('Error analizando logs:', error);
        return 'Error al analizar los logs. Intenta de nuevo más tarde.';
    }
}

// Función para generar reportes automáticos a través del proxy
async function generateReportWithAI(data, reportType = 'general') {
    try {
        if (!validateAIConfig()) {
            return 'Servicio de IA no disponible.';
        }

        const response = await window.authenticatedFetch(`${AI_CONFIG.proxy.baseUrl}/generate-report`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ data, reportType })
        });

        if (!response.ok) {
            throw new Error(`Error del servidor: ${response.status}`);
        }

        const result = await response.json();
        return result.response;
    } catch (error) {
        console.error('Error generando reporte:', error);
        return 'Error al generar el reporte. Intenta de nuevo más tarde.';
    }
}

// Función para sugerencias inteligentes de auditoría
async function getAuditSuggestions(logs, currentContext = {}) {
    const contextText = Object.keys(currentContext).length > 0 ?
        `\nContexto actual: ${JSON.stringify(currentContext)}` : '';

    const prompt = `Como experto en auditoría para CFE INSIGHT, analiza estos logs y el contexto actual, y proporciona 3-5 sugerencias específicas de mejora:${contextText}\n\nLogs recientes:\n${logs.map(log =>
        `[${log.timestamp}] ${log.username}: ${log.action} en ${log.entity || 'N/A'}`
    ).join('\n')}\n\nSugerencias:`;

    return await callAI(prompt, 'auditoria');
}

// Función para logging de interacciones con IA
function logAIInteraction(provider, prompt, response, context) {
    aiInteractionsLog.push({
        id: Date.now(),
        timestamp: new Date().toISOString(),
        provider: provider,
        context: context,
        promptLength: prompt.length,
        responseLength: response.length,
        user: getCurrentSession()?.name || 'unknown'
    });
    if (aiInteractionsLog.length > 100) {
        aiInteractionsLog.splice(0, aiInteractionsLog.length - 100);
    }
}

// Función para obtener estadísticas de uso de IA
function getAIUsageStats() {
    const stats = {
        totalInteractions: aiInteractionsLog.length,
        byProvider: {},
        byContext: {},
        recentActivity: aiInteractionsLog.slice(-10)
    };
    aiInteractionsLog.forEach(log => {
        stats.byProvider[log.provider] = (stats.byProvider[log.provider] || 0) + 1;
        stats.byContext[log.context] = (stats.byContext[log.context] || 0) + 1;
    });
    return stats;
}

// Función para chat inteligente con contexto histórico
async function intelligentChatResponse(message, chatHistory = [], userRole = 'user') {
    const historyText = chatHistory.slice(-5).map(msg =>
        `${msg.role === 'user' ? 'Usuario' : 'Asistente'}: ${msg.message}`
    ).join('\n');

    const roleContext = {
        'user': 'El usuario es un usuario estándar que necesita soporte técnico.',
        'admin': 'El usuario es administrador del sistema con acceso completo.'
    };

    const prompt = `Contexto: ${roleContext[userRole] || 'Usuario general'}\n\nHistorial de conversación:\n${historyText}\n\nMensaje actual: ${message}\n\nResponde de manera útil y profesional. Si la consulta es muy técnica o requiere acción humana, sugiere escalar a soporte humano.`;

    return await callAI(prompt, 'chat');
}

// ============================================
// GLOBAL ERROR HANDLING & LOADING STATES
// ============================================

// Global loading overlay
let loadingOverlay = null;
let loadingCount = 0;

function createLoadingOverlay() {
    if (!loadingOverlay) {
        loadingOverlay = document.createElement('div');
        loadingOverlay.id = 'globalLoadingOverlay';
        loadingOverlay.style.cssText = `
            position: fixed;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            background: rgba(0, 0, 0, 0.5);
            display: flex;
            align-items: center;
            justify-content: center;
            z-index: 9999;
            backdrop-filter: blur(3px);
        `;

        const spinner = document.createElement('div');
        spinner.style.cssText = `
            width: 60px;
            height: 60px;
            border: 5px solid #f3f3f3;
            border-top: 5px solid #3498db;
            border-radius: 50%;
            animation: spin 1s linear infinite;
        `;

        const style = document.createElement('style');
        style.textContent = `
            @keyframes spin {
                0% { transform: rotate(0deg); }
                100% { transform: rotate(360deg); }
            }
        `;

        loadingOverlay.appendChild(spinner);
        document.head.appendChild(style);
    }
    return loadingOverlay;
}

// Show global loading indicator
function showLoading(show = true) {
    if (show) {
        loadingCount++;
        const overlay = createLoadingOverlay();
        if (!overlay.parentElement) {
            document.body.appendChild(overlay);
        }
        overlay.style.display = 'flex';
    } else {
        loadingCount = Math.max(0, loadingCount - 1);
        if (loadingCount === 0 && loadingOverlay) {
            loadingOverlay.style.display = 'none';
        }
    }
}

// Retry logic for failed API calls
async function retryAPICall(apiFunction, retries = 3, delay = 1000) {
    for (let i = 0; i < retries; i++) {
        try {
            const result = await apiFunction();
            if (result && result.success) {
                return result;
            }
            // If not successful but no error thrown, continue retrying
            if (i < retries - 1) {
                await new Promise(resolve => setTimeout(resolve, delay * (i + 1)));
            }
        } catch (error) {
            if (i === retries - 1) {
                throw error; // Last attempt failed
            }
            // Wait before retrying
            await new Promise(resolve => setTimeout(resolve, delay * (i + 1)));
        }
    }
    throw new Error('Máximo número de reintentos alcanzado');
}

// Wrap API calls with error handling
async function safeAPICall(apiFunction, options = {}) {
    const {
        showLoading: shouldShowLoading = true,
        showErrorToast = true,
        errorMessage = 'Error al procesar la solicitud',
        retries = 0
    } = options;

    try {
        if (shouldShowLoading) showLoading(true);

        let result;
        if (retries > 0) {
            result = await retryAPICall(apiFunction, retries);
        } else {
            result = await apiFunction();
        }

        if (!result || !result.success) {
            const error = result?.error || errorMessage;
            if (showErrorToast) showError(error);
            return { success: false, error };
        }

        return result;
    } catch (error) {
        console.error('API Call Error:', error);
        if (showErrorToast) {
            showError(error.message || errorMessage);
        }
        return { success: false, error: error.message || errorMessage };
    } finally {
        if (shouldShowLoading) showLoading(false);
    }
}

// ============================================
// INTEGRACIÓN CON SISTEMA DE NOTIFICACIONES
// ============================================

/**
 * Enviar notificación de compromiso próximo a vencer
 * @param {Object} commitment - Objeto del compromiso
 */
function notifyCommitmentDueSoon(commitment) {
    if (window.NotificationSystem) {
        const daysLeft = Math.ceil((new Date(commitment.deadline) - new Date()) / (1000 * 60 * 60 * 24));
        window.NotificationSystem.warning(
            'Compromiso próximo a vencer',
            `"${commitment.description}" vence en ${daysLeft} día(s)`,
            { commitmentId: commitment.id, type: 'commitment_due' }
        );
    }
}

/**
 * Enviar notificación de nueva auditoría asignada
 * @param {Object} audit - Objeto de la auditoría
 */
function notifyNewAudit(audit) {
    if (window.NotificationSystem) {
        window.NotificationSystem.info(
            'Nueva auditoría asignada',
            `Se te ha asignado la auditoría "${audit.title}"`,
            { auditId: audit.id, type: 'audit_assigned' }
        );
    }
}

/**
 * Enviar notificación de éxito en operación
 * @param {string} operation - Descripción de la operación
 */
function notifySuccess(operation) {
    if (window.NotificationSystem) {
        window.NotificationSystem.success('Operación exitosa', operation);
    }
}

/**
 * Enviar notificación de error en operación
 * @param {string} operation - Descripción de la operación
 * @param {string} errorDetail - Detalle del error
 */
function notifyError(operation, errorDetail = '') {
    if (window.NotificationSystem) {
        const message = errorDetail ? `${operation}: ${errorDetail}` : operation;
        window.NotificationSystem.error('Error', message);
    }
}

/**
 * Verificar compromisos próximos a vencer y enviar notificaciones
 * Debe llamarse al cargar el dashboard o periódicamente
 */
async function checkUpcomingCommitments() {
    try {
        // Verificar si API está disponible
        if (!window.API || !window.API.Commitments) {
            return;
        }

        const result = API?.Commitments?.getAll
            ? await API.Commitments.getAll()
            : { success: false, data: [] };
        if (!result.success || !result.data) {
            return;
        }

        const commitments = result.data;
        const today = new Date();
        const threeDaysFromNow = new Date(today.getTime() + (3 * 24 * 60 * 60 * 1000));

        commitments.forEach(commitment => {
            if (commitment.status !== 'cumplido') {
                const deadline = new Date(commitment.deadline);

                // Notificar si vence en los próximos 3 días
                if (deadline >= today && deadline <= threeDaysFromNow) {
                    const daysLeft = Math.ceil((deadline - today) / (1000 * 60 * 60 * 24));

                    // Verificar si ya se notificó hoy
                    const notifKey = `notified_commitment_${commitment.id}_${today.toDateString()}`;
                    if (!sessionStorage.getItem(notifKey)) {
                        notifyCommitmentDueSoon(commitment);
                        sessionStorage.setItem(notifKey, 'true');
                    }
                }
            }
        });
    } catch (error) {
        console.error('Error verificando compromisos:', error);
    }
}

/**
 * Inicializar verificación periódica de notificaciones
 * Llamar al cargar la aplicación
 */
function initNotificationChecks() {
    // Verificar inmediatamente
    checkUpcomingCommitments();

    // Verificar cada 30 minutos
    setInterval(checkUpcomingCommitments, 30 * 60 * 1000);
}

/**
 * Crear celda con texto censurado (para emails y teléfonos)
 * @param {string} text - Texto a censurar
 * @param {boolean} isVisible - Si debe mostrarse el texto completo
 * @returns {HTMLElement|string} - Elemento HTML o texto
 */
function createCensoredCell(text, isVisible) {
    if (!text) return '';

    if (isVisible) {
        return text;
    }

    // Censurar: mostrar primeros 3 caracteres y últimos 2, resto con asteriscos
    if (text.length <= 5) {
        return '*'.repeat(text.length);
    }

    const start = text.substring(0, 3);
    const end = text.substring(text.length - 2);
    const middle = '*'.repeat(Math.max(1, text.length - 5));

    return start + middle + end;
}

/**
 * Crear celda con contraseña censurada
 * @param {string} password - Contraseña a censurar
 * @param {boolean} isVisible - Si debe mostrarse la contraseña completa
 * @returns {HTMLElement|string} - Elemento HTML o texto
 */
function createPasswordCell(password, isVisible) {
    if (!password) return '';

    if (isVisible) {
        return password;
    }

    return '*'.repeat(8);
}

// ===== Notificaciones y mensajes unificados =====
(function () {
    const TYPES = {
        success: { color: '#2e7d32', icon: 'bi-check-circle-fill', title: 'Listo', duration: 3500 },
        error: { color: '#c62828', icon: 'bi-x-octagon-fill', title: 'Error', duration: 8000 },
        warning: { color: '#ef6c00', icon: 'bi-exclamation-triangle-fill', title: 'Revisa los datos', duration: 6000 },
        info: { color: '#1565c0', icon: 'bi-info-circle-fill', title: 'Información', duration: 4000 }
    };

    function getContainer() {
        let box = document.getElementById('toastContainer');
        if (!box) {
            box = document.createElement('div');
            box.id = 'toastContainer';
            box.setAttribute('aria-live', 'polite');
            box.style.cssText = 'position:fixed;top:20px;right:20px;z-index:100000;display:flex;flex-direction:column;gap:10px;max-width:min(420px,calc(100vw - 40px));pointer-events:none;';
            document.body.appendChild(box);
            const style = document.createElement('style');
            style.textContent = '@keyframes toastIn{from{transform:translateX(30px);opacity:0}to{transform:none;opacity:1}}';
            document.head.appendChild(style);
        }
        return box;
    }

    function notify(type, message, options = {}) {
        const cfg = TYPES[type] || TYPES.info;
        const text = String(message ?? '').trim();
        if (!text || !document.body) return null;
        const box = getContainer();
        const key = type + '|' + text;
        [...box.children].forEach(t => { if (t.dataset.key === key) t.remove(); });

        const toast = document.createElement('div');
        toast.dataset.key = key;
        toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
        toast.style.cssText = `pointer-events:auto;background:${cfg.color};color:#fff;padding:14px 16px;border-radius:8px;box-shadow:0 4px 12px rgba(0,0,0,.3);display:flex;gap:12px;align-items:flex-start;animation:toastIn .25s ease-out;`;

        const icon = document.createElement('i');
        icon.className = `bi ${cfg.icon}`;
        icon.style.fontSize = '22px';

        const body = document.createElement('div');
        body.style.flex = '1';
        const title = document.createElement('strong');
        title.style.display = 'block';
        title.textContent = options.title || cfg.title;
        const span = document.createElement('span');
        span.style.whiteSpace = 'pre-line';
        span.textContent = text; // textContent: sin riesgo de XSS ni doble escape
        body.append(title, span);

        const close = document.createElement('button');
        close.type = 'button';
        close.setAttribute('aria-label', 'Cerrar');
        close.textContent = '×';
        close.style.cssText = 'background:none;border:none;color:#fff;font-size:20px;line-height:1;cursor:pointer;padding:0;';
        close.addEventListener('click', () => toast.remove());

        toast.append(icon, body, close);
        box.appendChild(toast);

        const duration = options.duration ?? cfg.duration;
        if (duration > 0) setTimeout(() => toast.remove(), duration);
        return toast;
    }

    // Convierte errores técnicos (Supabase/PostgREST/red) en mensajes claros
    const TECHNICAL = /column|relation|schema|violates|syntax|PGRST|postgres|supabase|constraint|undefined|is not a function|cannot read/i;
    function getFriendlyError(err, fallback) {
        const base = fallback || 'Ocurrió un error inesperado. Intenta de nuevo.';
        const msg = String(typeof err === 'string' ? err
            : (err?.message || err?.error?.message || (typeof err?.error === 'string' ? err.error : '')) || '');
        const code = String(err?.code || err?.error?.code || '');
        if (!msg && !code) return base;
        console.error('🔎 Detalle técnico del error:', err);

        if (/failed to fetch|networkerror|load failed|network request failed/i.test(msg) || navigator.onLine === false)
            return 'No hay conexión con el servidor. Revisa tu internet e intenta de nuevo.';
        if (/timeout|timed out/i.test(msg)) return 'El servidor tardó demasiado en responder. Intenta de nuevo.';
        if (/jwt expired|invalid jwt|usuario no autenticado|not authenticated/i.test(msg))
            return 'Tu sesión expiró. Inicia sesión de nuevo.';
        if (code === '42501' || /row-level security|permission denied/i.test(msg))
            return 'No tienes permiso para realizar esta acción.';
        if (code === '23505' || /duplicate key|already exists/i.test(msg))
            return 'Ya existe un registro con esos datos.';
        if (code === '23503' || /foreign key/i.test(msg))
            return /update or delete/i.test(msg)
                ? 'No se puede eliminar porque hay información que depende de este registro (por ejemplo, compromisos asociados).'
                : 'Uno de los datos relacionados no existe o ya fue eliminado.';
        if (code === '23502' || /null value in column/i.test(msg)) {
            const col = /column "([^"]+)"/.exec(msg)?.[1];
            return col ? `Falta completar un campo obligatorio (${col}).` : 'Faltan campos obligatorios.';
        }
        if (code === '22P02' || /invalid input syntax/i.test(msg)) return 'Hay un dato con formato inválido.';
        if (code === 'PGRST116') return 'No se encontró el registro. Puede haber sido eliminado.';
        if (code === 'PGRST204' || code === '42703' || /could not find the .* column/i.test(msg))
            return 'La base de datos no está actualizada para esta función. Contacta al administrador.';
        return TECHNICAL.test(msg) ? base : msg; // los mensajes propios de la app ya vienen en español
    }

    const api = {
        success: (m, o) => notify('success', m, o),
        warning: (m, o) => notify('warning', m, o),
        info: (m, o) => notify('info', m, o),
        // errOrMsg: texto u objeto de error. o.prefix = qué acción falló.
        error: (errOrMsg, o = {}) => {
            const reason = getFriendlyError(errOrMsg, o.fallback);
            return notify('error', o.prefix ? `${o.prefix}: ${reason}` : reason, o);
        },
        // Para mensajes antes de redirigir o recargar la página
        flash: (type, message) => {
            try { sessionStorage.setItem('flashToast', JSON.stringify({ type, message })); } catch (_) { }
        }
    };
    window.notify = api;
    window.getFriendlyError = getFriendlyError;

    // Compatibilidad con el código existente
    window.showSuccess = (m, d) => api.success(m, { duration: d });
    window.showError = (m, d) => api.error(m, { duration: d });
    window.showWarning = (m, d) => api.warning(m, { duration: d });
    window.showInfo = (m, d) => api.info(m, { duration: d });

    // Catálogo único de textos
    window.MSG = {
        commitment: {
            created: 'Compromiso creado correctamente.', updated: 'Compromiso actualizado correctamente.',
            deleted: 'Compromiso eliminado correctamente.', notFound: 'No se encontró el compromiso.',
            createFailed: 'No se pudo crear el compromiso', updateFailed: 'No se pudieron guardar los cambios del compromiso',
            deleteFailed: 'No se pudo eliminar el compromiso'
        },
        entity: {
            created: 'Entidad creada correctamente.', updated: 'Entidad modificada correctamente.',
            deleted: 'Entidad eliminada correctamente.',
            createFailed: 'No se pudo crear la entidad', updateFailed: 'No se pudo modificar la entidad',
            deleteFailed: 'No se pudo eliminar la entidad'
        },
        user: {
            created: 'Usuario creado correctamente.', updated: 'Usuario actualizado correctamente.',
            deleted: 'Usuario eliminado correctamente.',
            createFailed: 'No se pudo crear el usuario', updateFailed: 'No se pudo actualizar el usuario',
            deleteFailed: 'No se pudo eliminar el usuario'
        },
        group: {
            created: 'Grupo creado correctamente.', updated: 'Grupo actualizado correctamente.',
            deleted: 'Grupo eliminado correctamente.',
            createFailed: 'No se pudo crear el grupo', updateFailed: 'No se pudo actualizar el grupo',
            deleteFailed: 'No se pudo eliminar el grupo'
        }
    };

    // Errores no capturados: aviso genérico (máx. uno cada 5 s). Desactivable con window.NOTIFY_GLOBAL_ERRORS = false
    let lastGlobal = 0;
    window.addEventListener('unhandledrejection', (e) => {
        if (e.reason?.name === 'AbortError') return;
        console.error('Promesa sin manejar:', e.reason);
        if (window.NOTIFY_GLOBAL_ERRORS === false) return;
        const now = Date.now();
        if (now - lastGlobal < 5000) return;
        lastGlobal = now;
        api.error(e.reason);
    });

    // Mostrar el mensaje guardado con notify.flash() tras redirigir o recargar
    document.addEventListener('DOMContentLoaded', () => {
        try {
            const raw = sessionStorage.getItem('flashToast');
            if (!raw) return;
            sessionStorage.removeItem('flashToast');
            const { type, message } = JSON.parse(raw);
            notify(type, message);
        } catch (_) { }
    });
})();