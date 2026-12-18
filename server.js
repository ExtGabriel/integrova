
require('dotenv').config();

// Validar variables de entorno críticas
const requiredEnvVars = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'];
const missingEnvVars = requiredEnvVars.filter(varName => !process.env[varName]);

if (missingEnvVars.length > 0) {
    console.error('❌ ERROR: Faltan las siguientes variables de entorno:');
    missingEnvVars.forEach(varName => console.error(`   - ${varName}`));
    console.error('\n📝 Por favor, crea un archivo .env basado en .env.example');
    process.exit(1);
}

console.log('✅ Variables de entorno cargadas correctamente');
console.log('🔗 Supabase URL:', process.env.SUPABASE_URL ? '✅ Configurada' : '❌ No configurada');

// ============================================
// UTILIDADES DE VALIDACIÓN Y NORMALIZACIÓN
// ============================================

// REGLA 2: Parsear y validar metadata
function parseMetadata(metadataInput) {
    if (!metadataInput) return null;

    // Si ya es objeto, retornarlo
    if (typeof metadataInput === 'object' && !Array.isArray(metadataInput)) {
        return metadataInput;
    }

    // Si es string, intentar parsear
    if (typeof metadataInput === 'string') {
        try {
            const parsed = JSON.parse(metadataInput);
            if (typeof parsed === 'object' && !Array.isArray(parsed)) {
                return parsed;
            }
            return null;
        } catch (error) {
            console.error('❌ Error parseando metadata:', error.message);
            return null;
        }
    }

    return null;
}

// REGLA 4: Validar email con regex
function validateEmail(email) {
    if (!email) return true; // Email opcional
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(email);
}

// REGLA 3: Normalizar email (trim + lowercase)
function normalizeEmail(email) {
    if (!email) return null;
    return email.toLowerCase().trim();
}

// REGLA 4: Validar formato de teléfono (mínimo 7 dígitos)
function validatePhone(phone) {
    if (!phone) return true; // Phone opcional
    const digitsOnly = phone.replace(/[^0-9+]/g, '');
    return digitsOnly.length >= 7 && digitsOnly.length <= 20;
}

// REGLA 3: Normalizar teléfono (eliminar espacios y caracteres no numéricos excepto +)
function normalizePhone(phone) {
    if (!phone) return null;
    // Eliminar espacios y caracteres especiales excepto +
    return phone.replace(/[\s\-()]/g, '').trim();
}

// REGLA 4: Validar relationship_type (solo valores permitidos)
function validateRelationshipType(value) {
    if (!value) return true;
    const validTypes = ['parent', 'child', 'none'];
    return validTypes.includes(value.toLowerCase());
}

// REGLA 3: Normalizar relationship_type
function normalizeRelationshipType(value, isGroup) {
    if (!isGroup) return 'none';
    if (!value) return 'none';
    const normalized = value.toLowerCase().trim();
    if (normalized === 'padre' || normalized === 'parent') return 'parent';
    if (normalized === 'hijo' || normalized === 'child') return 'child';
    return 'none';
}

// REGLA 3: Normalizar is_group a booleano válido
function normalizeBoolean(value) {
    if (value === true || value === 'true' || value === 1 || value === '1') return true;
    if (value === false || value === 'false' || value === 0 || value === '0') return false;
    return false;
}

function parseIdList(input) {
    if (!input) return [];
    if (Array.isArray(input)) {
        return input
            .map(item => (typeof item === 'object' && item?.id ? item.id : item))
            .map(item => (item !== null && item !== undefined ? String(item).trim() : ''))
            .filter(Boolean);
    }

    return String(input)
        .split(',')
        .map(value => value.trim())
        .filter(Boolean);
}

// REGLA 14: Limitar longitud y sanitizar texto libre
function sanitizeAndTruncate(text, maxLength = 1024) {
    if (!text) return null;
    const trimmed = text.trim();
    if (trimmed.length > maxLength) {
        console.warn(`⚠️  Texto truncado de ${trimmed.length} a ${maxLength} caracteres`);
        return trimmed.substring(0, maxLength);
    }
    return trimmed;
}

// Parsear números con formato de moneda
function parseNumber(value) {
    if (typeof value === 'number') return value;
    if (typeof value === 'string') {
        // Limpiar formato de moneda y convertir
        const cleanValue = value.replace(/[$,\s]/g, '');
        const parsed = parseFloat(cleanValue);
        return isNaN(parsed) ? 0 : parsed;
    }
    return 0;
}

// ============================================
// MIDDLEWARES DE SEGURIDAD Y PERMISOS
// ============================================

// ============================================
// ROLES CANÓNICOS (ÚNICA FUENTE DE VERDAD: `public.users.role`)
// ============================================
// La identidad y el rol NUNCA se toman del DOM, de `data-user-role`, de
// localStorage/sessionStorage ni de cabeceras enviadas por el cliente.
// Todas las peticiones pasan por `authenticateToken`, que valida el token
// contra Supabase Auth y consulta el rol real en la base de datos.

function normalizeRoleName(role) {
    return String(role || '').trim().toLowerCase();
}

// Unifica alias históricos para que un mismo rol no tenga permisos distintos.
function canonicalRoleName(role) {
    const normalized = normalizeRoleName(role);
    if (normalized === 'admin') return 'administrador';
    if (normalized === 'auditor senior') return 'auditor_senior';
    if (normalized === 'client') return 'cliente';
    return normalized;
}

// Administración: gestión de usuarios y escrituras destructivas (DELETE).
const ADMIN_ROLES = ['administrador', 'admin', 'programador'];

// Acceso amplio de lectura: sin el filtro restrictivo de asignación de cliente.
const BROAD_ACCESS_ROLES = [
    'administrador', 'admin', 'programador',
    'socio',
    'auditor', 'auditor_senior'
];

// Roles que pueden crear/editar datos. No habilitan borrados destructivos.
const EDITOR_ROLES = [...BROAD_ACCESS_ROLES];

const CLIENT_ROLE_NAMES = ['cliente', 'client'];

function isAdminRole(role) {
    return ADMIN_ROLES.includes(canonicalRoleName(role));
}
function isEditorRole(role) {
    return EDITOR_ROLES.includes(canonicalRoleName(role));
}
function isClientRole(role) {
    return CLIENT_ROLE_NAMES.includes(canonicalRoleName(role));
}
function hasBroadDataAccess(role) {
    return BROAD_ACCESS_ROLES.includes(canonicalRoleName(role));
}
// Solo el rol cliente recibe el filtro de asignación. Los roles amplios
// (administrador, auditor, auditor_senior, socio) nunca lo reciben, aunque
// un valor manipulado intentara asemejarse a un cliente.
function needsClientFilter(role) {
    return isClientRole(role) && !hasBroadDataAccess(role);
}

// Única fuente de identidad del usuario: la sesión verificada por el middleware.
function getAuthenticatedUserId(req) {
    return req?.user?.id ? String(req.user.id) : null;
}

// ============================================
// MIDDLEWARE DE AUTENTICACIÓN JWT
// ============================================

// Lista de endpoints públicos que no requieren autenticación
// NOTA: Usamos req.originalUrl porque app.use('/api/', ...) remueve el prefijo /api
const PUBLIC_ENDPOINTS = [
    '/api/health',
    '/api/auth/login',
    '/api/auth/logout' // Permitir logout sin token (por si el token expiró)
];

// Middleware principal de autenticación JWT
async function authenticateToken(req, res, next) {
    // Permitir endpoints públicos - usar originalUrl para obtener la ruta completa
    const requestPath = (req.originalUrl || req.url || '').split('?')[0];
    if (PUBLIC_ENDPOINTS.some(endpoint => requestPath === endpoint || requestPath.startsWith(endpoint + '/'))) {
        return next();
    }

    const authHeader = req.headers.authorization;
    
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({
            success: false,
            error: 'Token de autenticación requerido',
            code: 'AUTH_REQUIRED'
        });
    }

    const token = authHeader.substring(7).trim();
    if (!token) {
        return res.status(401).json({
            success: false,
            error: 'Token inválido o expirado',
            code: 'INVALID_TOKEN'
        });
    }
    
    try {
        const { data: { user }, error } = await supabase.auth.getUser(token);

        if (error || !user) {
            return res.status(401).json({
                success: false,
                error: 'Token inválido o expirado',
                code: 'INVALID_TOKEN'
            });
        }

        // Rol REAL desde la base de datos en CADA petición (fail-closed).
        const { data: userProfile, error: profileError } = await supabase
            .from('users')
            .select('id, role, full_name, email, username, is_active')
            .eq('id', user.id)
            .maybeSingle();

        if (profileError) {
            console.error('❌ No se pudo verificar el rol del usuario:', profileError.message);
            return res.status(403).json({
                success: false,
                error: 'No se pudo verificar el rol del usuario',
                code: 'ROLE_LOOKUP_FAILED'
            });
        }
        if (!userProfile) {
            return res.status(403).json({
                success: false,
                error: 'El usuario no tiene un perfil autorizado',
                code: 'NO_USER_PROFILE'
            });
        }
        if (userProfile.is_active === false) {
            return res.status(403).json({
                success: false,
                error: 'El usuario está inactivo',
                code: 'USER_INACTIVE'
            });
        }

        const role = canonicalRoleName(userProfile.role);
        if (!role) {
            return res.status(403).json({
                success: false,
                error: 'El usuario no tiene un rol asignado',
                code: 'NO_USER_ROLE'
            });
        }
        
        req.user = {
            id: user.id,
            email: user.email || userProfile.email || null,
            role,
            profile: userProfile
        };
        
        next();
    } catch (err) {
        console.error('❌ Error en autenticación:', err);
        return res.status(500).json({ 
            success: false, 
            error: 'Error interno de autenticación',
            code: 'AUTH_ERROR'
        });
    }
}

// ============================================
// MIDDLEWARES DE AUTORIZACIÓN POR ROL
// ============================================

// Solo administradores (gestión de usuarios)

// Roles internos (visibilidad completa, sin filtro "solo asignado" de cliente)
const INTERNAL_ROLES = ['admin', 'administrador', 'programador', 'socio', 'auditor', 'auditor senior', 'auditor_senior'];
const AUDIT_ACCESS_ROLES = ['admin', 'administrador', 'programador', 'socio', 'auditor', 'auditor senior', 'auditor_senior'];

function requireRoles(allowedRoles, errorCode = 'FORBIDDEN', errorMessage = 'Acceso denegado.') {
    const allowed = new Set((allowedRoles || []).map(r => normalizeRoleName(r)));
    return function (req, res, next) {
        const role = normalizeRoleName(req?.user?.role || '');
        if (!req.user) {
            return res.status(401).json({ success: false, error: 'Autenticación requerida', code: 'AUTH_REQUIRED' });
        }
        if (!allowed.has(role)) {
            if (isClientRole(role)) {
                return res.status(403).json({ success: false, error: 'Acceso restringido: su permiso de cliente no permite esta acción.', code: errorCode });
            }
            return res.status(403).json({ success: false, error: errorMessage, code: errorCode });
        }
        next();
    };
}

function requireInternalRole(req, res, next) {
    return requireRoles(INTERNAL_ROLES, 'INTERNAL_ROLE_REQUIRED', 'Acceso denegado. Se requiere un rol interno autorizado.')(req, res, next);
}

function requireAuditAccess(req, res, next) {
    const role = normalizeRoleName(req?.user?.role || '');
    if (!req.user) {
        return res.status(401).json({ success: false, error: 'Autenticación requerida', code: 'AUTH_REQUIRED' });
    }
    if (isClientRole(role)) {
        return res.status(403).json({ success: false, error: 'Acceso restringido: su permiso está restringido y no puede ingresar a procedimientos de auditoría.', code: 'CLIENT_AUDIT_FORBIDDEN' });
    }
    if (!AUDIT_ACCESS_ROLES.includes(role)) {
        return res.status(403).json({ success: false, error: 'Acceso denegado. Se requiere rol interno de auditoría.', code: 'AUDIT_ROLE_REQUIRED' });
    }
    next();
}

async function canClientAccessRecord(record, userId) {
    if (!userId || !record) return false;
    if (record.commitment_id && await canClientAccessCommitment(userId, record.commitment_id)) return true;
    if (record.commitment && await canClientAccessCommitment(userId, record.commitment)) return true;
    const entityRef = record.entity_id || record.entityId || record.entity || null;
    if (entityRef && await canClientAccessEntity(userId, entityRef)) return true;
    if (isRecordAssignedToClient(record, userId)) return true;
    return false;
}

function requireNonClientForCommitmentMutation(req, res, next) {
    if (isClientRole(req?.user?.role)) {
        return res.status(403).json({ success: false, error: 'Acceso restringido: el rol cliente no puede crear, editar ni eliminar compromisos.', code: 'CLIENT_COMMITMENT_FORBIDDEN' });
    }
    next();
}

function requireAdmin(req, res, next) {
    if (!req.user || !isAdminRole(req.user.role)) {
        return res.status(403).json({ 
            success: false, 
            error: 'Acceso denegado. Se requiere rol de administrador.',
            code: 'ADMIN_REQUIRED'
        });
    }
    next();
}

// Crear/editar datos (administrador, socio, auditor, auditor senior).
// NO autoriza escrituras destructivas: para eso está `requireDestructive`.
function requireEditor(req, res, next) {
    if (!req.user || !isEditorRole(req.user.role)) {
        return res.status(403).json({ 
            success: false, 
            error: 'Acceso denegado. Se requiere rol de socio, administrador o auditor.',
            code: 'EDITOR_REQUIRED'
        });
    }
    next();
}

// Escrituras destructivas (DELETE): solo administradores.
function requireDestructive(req, res, next) {
    if (!req.user || !isAdminRole(req.user.role)) {
        return res.status(403).json({
            success: false,
            error: 'Acceso denegado. Solo administradores pueden realizar escrituras destructivas.',
            code: 'DESTRUCTIVE_REQUIRED'
        });
    }
    next();
}

// Cualquier usuario autenticado (ya verificado por authenticateToken)
function requireAuth(req, res, next) {
    if (!req.user) {
        return res.status(401).json({ 
            success: false, 
            error: 'Autenticación requerida',
            code: 'AUTH_REQUIRED'
        });
    }
    next();
}

// Middleware legacy para compatibilidad (deprecado)
function isSocioOrAdmin(req, res, next) {
    const userRole = req.user?.role;
    if (!userRole || !isEditorRole(userRole)) {
        return res.status(403).json({
            success: false,
            error: 'No tiene permisos para esta acción. Se requiere rol de socio o administrador.'
        });
    }
    next();
}

// ============================================
// RATE LIMITING
// ============================================

// Contadores en memoria: clave -> { count, resetTime }
// Las claves llevan prefijo (user:, ip:, ai:, upload:, authfail:) para no mezclar límites
const requestCounts = new Map();
const RATE_LIMIT_WINDOW = 15 * 60 * 1000; // 15 minutos

// Límite general por usuario autenticado (cada usuario tiene su propio contador)
const RATE_LIMIT_MAX_REQUESTS = 5000;

// Intentos con token inválido o ausente (401) permitidos por IP antes de bloquear.
// Se cuentan solo los fallos para no afectar a usuarios legítimos que comparten
// la misma IP pública (por ejemplo, toda una oficina o el proxy de Vercel).
const RATE_LIMIT_MAX_AUTH_FAILURES_PER_IP = 300;

// Límites estrictos por usuario para operaciones costosas (solo POST)
const STRICT_RATE_LIMITS = [
    {
        name: 'ai',          // consumo de la API de OpenAI
        max: 60,
        paths: ['/api/ai/']
    },
    {
        name: 'upload',      // subida y procesamiento de archivos
        max: 200,
        paths: [
            '/api/excel/upload',
            '/api/excel/preview',
            '/api/excel/process-temp',
            '/api/consultas/archivo',
            '/api/formularios/attachment',
            '/api/subdocuments/upload'
        ]
    }
];

// Endpoints EXENTOS del límite general (muy usados por la UI)
const RATE_LIMIT_EXCLUDED_PATHS = [
    '/api/observations',      // observaciones en formularios
    '/api/assignments',       // asignaciones de cuentas
    '/api/excel/datasets'     // historial de datasets
];

// Suma una petición al contador de `key`.
// Devuelve los segundos restantes de la ventana si se superó `max`, o null si está dentro del límite.
function consumeRateLimit(key, max, now = Date.now()) {
    const record = requestCounts.get(key);

    if (!record || now > record.resetTime) {
        requestCounts.set(key, { count: 1, resetTime: now + RATE_LIMIT_WINDOW });
        return null;
    }

    record.count++;

    if (record.count > max) {
        return Math.ceil((record.resetTime - now) / 1000);
    }

    return null;
}

// `code` indica qué límite se superó, para poder diagnosticarlo desde el navegador
function sendTooManyRequests(req, res, retryAfter, code) {
    console.warn(`⚠️ Rate limit (${code}) para ${req.user?.id || req.ip} en ${req.method} ${req.originalUrl}`);
    res.set('Retry-After', String(retryAfter));
    return res.status(429).json({
        success: false,
        error: 'Demasiadas solicitudes. Por favor, intenta más tarde.',
        code,
        retryAfter
    });
}

// Se aplica ANTES de la autenticación: cuando una IP acumula demasiados 401,
// se rechazan de inmediato sus peticiones SIN token. Las peticiones que traen
// un token siguen a authenticateToken, así un usuario con sesión válida nunca
// queda bloqueado por los fallos de otras peticiones desde la misma IP.
function authFailureRateLimiter(req, res, next) {
    const key = `authfail:${req.ip}`;
    const record = requestCounts.get(key);
    const now = Date.now();
    const hasBearerToken = (req.headers.authorization || '').startsWith('Bearer ');

    if (!hasBearerToken && record && now <= record.resetTime && record.count >= RATE_LIMIT_MAX_AUTH_FAILURES_PER_IP) {
        return sendTooManyRequests(req, res, Math.ceil((record.resetTime - now) / 1000), 'RATE_LIMIT_AUTH_FAILURES');
    }

    res.on('finish', () => {
        if (res.statusCode === 401) {
            consumeRateLimit(key, Infinity);
        }
    });

    next();
}

// Se aplica DESPUÉS de la autenticación: cuenta por usuario (req.user.id).
// Las rutas públicas (sin req.user) se cuentan por IP.
function rateLimiter(req, res, next) {
    const now = Date.now();
    const path = req.originalUrl || req.url || '';
    const clientKey = req.user?.id ? `user:${req.user.id}` : `ip:${req.ip}`;

    // Límites estrictos para IA y subidas de archivos
    if (req.method === 'POST') {
        for (const rule of STRICT_RATE_LIMITS) {
            if (rule.paths.some(p => path.startsWith(p))) {
                const retryAfter = consumeRateLimit(`${rule.name}:${clientKey}`, rule.max, now);
                if (retryAfter !== null) {
                    return sendTooManyRequests(req, res, retryAfter, `RATE_LIMIT_${rule.name.toUpperCase()}`);
                }
            }
        }
    }

    // Saltar el límite general para endpoints muy frecuentados por la UI
    if (RATE_LIMIT_EXCLUDED_PATHS.some(p => path.startsWith(p))) {
        return next();
    }

    const retryAfter = consumeRateLimit(clientKey, RATE_LIMIT_MAX_REQUESTS, now);
    if (retryAfter !== null) {
        return sendTooManyRequests(req, res, retryAfter, 'RATE_LIMIT_GENERAL');
    }

    next();
}

// Limpiar contadores antiguos cada 5 minutos
setInterval(() => {
    const now = Date.now();
    for (const [key, record] of requestCounts.entries()) {
        if (now > record.resetTime + RATE_LIMIT_WINDOW) {
            requestCounts.delete(key);
        }
    }
}, 5 * 60 * 1000);

const express = require('express');
const cors = require('cors');
const fetch = require('node-fetch');
const path = require('path');
const multer = require('multer');
const xlsx = require('xlsx');

const { createClient } = require('@supabase/supabase-js');

const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const SUPABASE_URL = process.env.SUPABASE_URL;

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

// ============================================
// UTILIDADES GENERALES
// ============================================

function parseIntWithDefault(value, defaultValue) {
    const parsed = parseInt(value, 10);
    return Number.isNaN(parsed) ? defaultValue : parsed;
}

function sanitizeString(input, maxLength = 255) {
    if (!input || typeof input !== 'string') {
        return null;
    }
    const trimmed = input.trim();
    if (!trimmed) {
        return null;
    }
    return trimmed.substring(0, maxLength);
}

// ============================================
// CONFIGURACIÓN DE CORREO ELECTRÓNICO (DESACTIVADA)
// ============================================
// Nota: El envío de correos está desactivado. Las notificaciones se manejan internamente.

const app = express();
const PORT = process.env.PORT || 3001;

// Configuración de CORS: permitir frontend (Vercel) y desarrollo local
const additionalFrontendOrigins = (process.env.FRONTEND_URLS || process.env.FRONTEND_URL || '')
    .split(',')
    .map(origin => origin.trim())
    .filter(Boolean);

const corsOptions = {
    origin: function (origin, callback) {
        const allowedOrigins = [
            'http://localhost:3000',      // Desarrollo local
            'http://localhost:3001',      // Servidor local (mismo puerto)
            'http://localhost:5000',      // Desarrollo local alternativo
            'http://localhost:8080',      // Desarrollo local alternativo
            'https://www.integrovagt.com', // Producción
            'https://integrovagt.com',    // Producción sin www
            ...additionalFrontendOrigins  // Frontend en Vercel o dominios personalizados
        ];

        const vercelPreviewRegex = /^https:\/\/[a-z0-9-]+\.vercel\.app$/i;
        const isVercelPreview = typeof origin === 'string' && vercelPreviewRegex.test(origin);

        // Permitir requests sin origin (por ejemplo, Postman, cURL, apps móviles)
        if (!origin || allowedOrigins.includes(origin) || isVercelPreview) {
            callback(null, true);
        } else {
            console.warn(`❌ CORS rechazado para origin: ${origin}`);
            console.warn('   ↳ Orígenes permitidos:', allowedOrigins);
            callback(new Error('CORS no permitido'));
        }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
        'Content-Type',
        'Authorization',
        'user-id',
        'entity-id',
        'commitment-id',
        // Cabeceras adicionales usadas por el navegador / navegadores modernos
        'cache-control',
        'pragma',
        'expires',
        // Algunas cabeceras comunes adicionales (defensivo)
        'x-requested-with',
        'accept',
        'origin'
    ],
    maxAge: 86400 // 24 horas
};

// Confiar solo en el primer proxy (Railway) para obtener la IP del cliente.
// Con `true` se aceptaría cualquier X-Forwarded-For enviado por el cliente, que es falsificable.
app.set('trust proxy', 1);

app.use(cors(corsOptions));
app.options('*', cors(corsOptions));
app.use(express.json({ limit: '50mb' })); // Aumentar límite para archivos
// ============================================
// DEFENSA EN PROFUNDIDAD: PROTECCIÓN DE PÁGINAS HTML SENSIBLES
// ============================================
// Barrera real: validación de sesión/rol en backend para APIs y datos + protectPage() en cliente.
// Este middleware añade control temprano para navegación directa a HTML sensible cuando hay token.
const SENSITIVE_PAGE_RULES = [
    { pattern: /(^|\/)pages\/usuarios\.html$/i, roles: ['admin', 'administrador', 'programador', 'socio', 'auditor', 'auditor_senior'] },
    { pattern: /(^|\/)pages\/usuarios-activos\.html$/i, roles: ['admin', 'administrador', 'programador'] },
    { pattern: /(^|\/)pages\/grupos\.html$/i, roles: ['admin', 'administrador', 'programador', 'socio', 'auditor', 'auditor_senior'] },
    { pattern: /(^|\/)pages\/registros\.html$/i, roles: ['admin', 'administrador', 'programador', 'socio', 'auditor', 'auditor_senior'] }, // cliente: sin acceso a registros globales; usa dashboard adaptado
    { pattern: /(^|\/)pages\/soporte_ia\.html$/i, roles: ['admin', 'administrador', 'programador', 'socio', 'auditor', 'auditor_senior'] },
    { pattern: /(^|\/)pages\/perfil\.html$/i, roles: ['admin', 'administrador', 'programador', 'socio', 'auditor', 'auditor_senior', 'cliente'] },
    { pattern: /(^|\/)pages\/crear-compromiso\.html$/i, roles: ['admin', 'administrador', 'programador', 'socio', 'auditor', 'auditor_senior'] },
    { pattern: /(^|\/)pages\/formularios\.html$/i, roles: ['admin', 'administrador', 'programador', 'socio', 'auditor', 'auditor_senior'] },
    { pattern: /(^|\/)audit\/.*\.html$/i, roles: ['admin', 'administrador', 'programador', 'socio', 'auditor', 'auditor_senior'] },
    { pattern: /(^|\/)pages\/consultas\.html$/i, roles: ['admin', 'administrador', 'programador', 'socio', 'auditor', 'auditor_senior'] },
    { pattern: /(^|\/)pages\/consultas_workspace\.html$/i, roles: ['admin', 'administrador', 'programador', 'socio', 'auditor', 'auditor_senior'] },
    { pattern: /(^|\/)pages\/plantillas\.html$/i, roles: ['admin', 'administrador', 'programador', 'socio', 'auditor', 'auditor_senior'] },
];

function extractTokenFromRequest(req) {
    const authHeader = req.headers.authorization || '';
    if (authHeader.startsWith('Bearer ')) return authHeader.substring(7);
    const q = req.query?.access_token;
    if (typeof q === 'string' && q) return q;
    const cookie = req.headers.cookie || '';
    const m = cookie.match(/(?:^|;\s*)(?:sb-access-token|access_token)=([^;]+)/i);
    if (m) {
        try { return decodeURIComponent(m[1]); } catch (_) { return m[1]; }
    }
    return null;
}

async function getAuthenticatedUserFromRequest(req) {
    const token = extractTokenFromRequest(req);
    if (!token) return { token: null, user: null, error: null };
    try {
        const { data: { user }, error } = await supabase.auth.getUser(token);
        if (error || !user) return { token, user: null, error: error || new Error('Invalid token') };
        const { data: userProfile, error: profileError } = await supabase
            .from('users')
            .select('id, role, full_name, email, username, is_active')
            .eq('id', user.id)
            .maybeSingle();
        if (profileError) return { token, user: null, error: profileError };
        if (!userProfile || userProfile.is_active === false) {
            return { token, user: null, error: new Error('Perfil de usuario no autorizado') };
        }
        const role = canonicalRoleName(userProfile.role);
        if (!role) return { token, user: null, error: new Error('Usuario sin rol asignado') };
        return {
            token,
            user: {
                id: user.id,
                email: user.email || userProfile.email || null,
                role,
                profile: userProfile
            },
            error: null
        };
    } catch (err) {
        return { token, user: null, error: err };
    }
}

function isSensitivePageRequest(reqPath) {
    const clean = (reqPath || '').split('?')[0];
    return SENSITIVE_PAGE_RULES.find(rule => rule.pattern.test(clean)) || null;
}

app.use(async (req, res, next) => {
    try {
        if (req.method !== 'GET' && req.method !== 'HEAD') return next();
        const rule = isSensitivePageRequest(req.path || req.originalUrl || '');
        if (!rule) return next();

        const { token, user, error } = await getAuthenticatedUserFromRequest(req);
        // Sin token (navegación browser normal) no podemos validar aquí: pasa y la barrera real es protectPage() + APIs.
        if (!token) return next();
        if (error || !user) {
            return res.status(401).type('html').send('<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Acceso restringido</title><style>body{font-family:system-ui,Segoe UI,Arial;margin:0;min-height:100vh;display:grid;place-items:center;background:#f6f7fb;color:#1f2937}.card{background:#fff;padding:28px 24px;border-radius:14px;max-width:560px;box-shadow:0 10px 30px rgba(0,0,0,.08);border:1px solid #e5e7eb}h1{margin:0 0 10px;font-size:1.3rem}p{margin:0 0 14px;line-height:1.5}a{color:#2563eb;text-decoration:none;font-weight:600}</style></head><body><div class="card"><h1>Sesión requerida</h1><p>No se pudo validar tu sesión. Inicia sesión para continuar.</p><a href="/pages/login.html">Ir a inicio de sesión</a></div></body></html>');
        }

        const role = normalizeRoleName(user.role);
        if (!rule.roles.map(normalizeRoleName).includes(role)) {
            if (isClientRole(role)) {
                return res.status(403).type('html').send('<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Acceso restringido</title><style>body{font-family:system-ui,Segoe UI,Arial;margin:0;min-height:100vh;display:grid;place-items:center;background:#f6f7fb;color:#1f2937}.card{background:#fff;padding:28px 24px;border-radius:14px;max-width:620px;box-shadow:0 10px 30px rgba(0,0,0,.08);border:1px solid #e5e7eb}h1{margin:0 0 10px;font-size:1.3rem;color:#b91c1c}p{margin:0 0 14px;line-height:1.5}.badge{display:inline-block;background:#fee2e2;color:#991b1b;padding:4px 10px;border-radius:999px;font-size:.8rem;font-weight:700;margin-bottom:10px}a{color:#2563eb;text-decoration:none;font-weight:600}</style></head><body><div class="card"><span class="badge">Permiso restringido</span><h1>No puedes ingresar a esta sección</h1><p>Tu perfil de <strong>cliente</strong> no tiene permiso para acceder a Procedimientos de Auditoría ni a otras áreas administrativas.</p><p>Si necesitas acceso, solicita autorización al administrador.</p><a href="/pages/dashboard.html">Volver al panel</a></div></body></html>');
            }
            return res.status(403).type('html').send('<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Acceso denegado</title><style>body{font-family:system-ui,Segoe UI,Arial;margin:0;min-height:100vh;display:grid;place-items:center;background:#f6f7fb;color:#1f2937}.card{background:#fff;padding:28px 24px;border-radius:14px;max-width:560px;box-shadow:0 10px 30px rgba(0,0,0,.08);border:1px solid #e5e7eb}h1{margin:0 0 10px;font-size:1.3rem}p{margin:0 0 14px;line-height:1.5}a{color:#2563eb;text-decoration:none;font-weight:600}</style></head><body><div class="card"><h1>Acceso denegado</h1><p>No tienes permisos para acceder a esta sección.</p><a href="/pages/dashboard.html">Volver al panel</a></div></body></html>');
        }

        req.user = req.user || user;
        return next();
    } catch (err) {
        console.error('Error en middleware de protección HTML:', err);
        return next();
    }
});

app.use(express.static(path.join(__dirname, 'CFE INSIGHT/App'))); // Servir archivos estáticos

// ============================================
// APLICAR SEGURIDAD GLOBAL A TODAS LAS RUTAS /api/
// ============================================

// Bloqueo por IP de intentos repetidos sin token válido (antes de autenticar)
app.use('/api/', authFailureRateLimiter);

// Autenticación JWT global para todas las rutas de API
// (los endpoints públicos se manejan dentro del middleware)
app.use('/api/', authenticateToken);

// Rate limiting por usuario (después de autenticar, para conocer req.user)
app.use('/api/', rateLimiter);

console.log('🔒 Seguridad habilitada: Rate Limiting + JWT Authentication en /api/');

// Configuración de multer para manejo de archivos
const storage = multer.memoryStorage();
const upload = multer({
    storage: storage,
    limits: { fileSize: 50 * 1024 * 1024 }, // 50MB máximo
    fileFilter: (req, file, cb) => {
        // Permitir archivos Excel, Word, PDF, imágenes, texto y comprimidos
        const allowedTypes = [
            'application/vnd.ms-excel',
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'application/msword',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'application/pdf',
            'text/plain',
            'image/jpeg',
            'image/png',
            'image/gif',
            'application/zip',
            'application/x-zip-compressed',
            'application/x-rar-compressed',
            'application/vnd.rar',
            'application/octet-stream'
        ];
        if (allowedTypes.includes(file.mimetype)) {
            cb(null, true);
        } else {
            cb(new Error('Tipo de archivo no permitido'), false);
        }
    }
});

// Configuración de IA
const AI_CONFIG = {
    openai: {
        apiKey: process.env.OPENAI_API_KEY,
        baseUrl: 'https://api.openai.com/v1',
        models: {
            chat: 'gpt-3.5-turbo',
            analysis: 'gpt-4'
        }
    }
};

// Contextos para CFE INSIGHT
const AI_CONTEXTS = {
    soporte: 'Eres un asistente experto en auditorías, compromisos y procesos relacionados con CFE INSIGHT. Proporciona respuestas útiles, precisas y profesionales en español. FORMATO DE RESPUESTA: Usa viñetas (•), numeración, y párrafos cortos. Incluye encabezados cuando sea apropiado. Si analizas datos, presenta hallazgos en tablas simples o listas estructuradas. Mantén un tono profesional pero accesible.',
    auditoria: 'Eres un analista de auditoría especializado. Analiza patrones en logs, identifica riesgos y proporciona recomendaciones específicas para CFE INSIGHT. FORMATO DE RESPUESTA: Estructura tus respuestas con: 1) Resumen Ejecutivo, 2) Hallazgos Principales (con viñetas), 3) Recomendaciones (numeradas), 4) Próximos Pasos. Usa tablas para datos cuantitativos.',
    reporte: 'Eres un generador de reportes automatizados. Crea informes claros, estructurados y accionables basados en datos proporcionados. FORMATO DE RESPUESTA: Siempre usa esta estructura: # Título del Reporte\n## Resumen Ejecutivo\n## Hallazgos Detallados\n- Punto 1\n- Punto 2\n## Recomendaciones\n1. Recomendación 1\n2. Recomendación 2\n## Conclusiones',
    chat: 'Eres un asistente de chat inteligente para CFE INSIGHT. Responde de manera amigable, técnica y útil, escalando consultas complejas a humanos cuando sea necesario. FORMATO DE RESPUESTA: Mantén conversaciones naturales pero usa viñetas para listas o pasos. Incluye emojis apropiados para hacer las respuestas más amigables.'
};

// Función para procesar archivos Excel
function processExcelFile(buffer, filename) {
    try {
        const workbook = xlsx.read(buffer, { type: 'buffer' });
        let content = `Archivo Excel: ${filename}\n\n`;

        workbook.SheetNames.forEach(sheetName => {
            const worksheet = workbook.Sheets[sheetName];
            const jsonData = xlsx.utils.sheet_to_json(worksheet, { header: 1 });

            content += `Hoja: ${sheetName}\n`;
            content += 'Datos:\n';

            // Mostrar primeras 10 filas para no sobrecargar
            const rowsToShow = jsonData.slice(0, 10);
            rowsToShow.forEach((row, index) => {
                content += `Fila ${index + 1}: ${JSON.stringify(row)}\n`;
            });

            if (jsonData.length > 10) {
                content += `... y ${jsonData.length - 10} filas más\n`;
            }
            content += '\n';
        });

        return content;
    } catch (error) {
        console.error('Error procesando Excel:', error);
        return `[Error procesando archivo Excel: ${filename}]`;
    }
}

// Función para procesar archivos Word
function processWordFile(buffer, filename) {
    // Para archivos Word, por ahora solo devolvemos metadatos
    // En producción, usar librerías como mammoth o officeparser
    return `[Archivo Word: ${filename}, tamaño: ${(buffer.length / 1024 / 1024).toFixed(2)} MB. Contenido no extraíble desde servidor - sugerir conversión a PDF o texto]`;
}

// Función para procesar PDFs
function processPDFFile(buffer, filename) {
    // Para PDFs, por ahora solo devolvemos metadatos
    // En producción, usar librerías como pdf-parse
    return `[Archivo PDF: ${filename}, tamaño: ${(buffer.length / 1024 / 1024).toFixed(2)} MB. Contenido no extraíble desde servidor - sugerir conversión a texto]`;
}

// Función para procesar imágenes
function processImageFile(buffer, filename) {
    return `[Archivo de imagen: ${filename}, tamaño: ${(buffer.length / 1024 / 1024).toFixed(2)} MB. Para análisis de imágenes, usar GPT-4 Vision en futuras versiones]`;
}

// Supabase Connection Test Endpoint
app.get('/api/test-supabase', requireAdmin, async (req, res) => {
    try {
        // Test basic connection
        const { data, error } = await supabase
            .from('users')
            .select('count')
            .limit(1);

        if (error) {
            return res.status(500).json({
                success: false,
                error: 'Error conectando a Supabase',
                details: error.message,
                config: {
                    url: process.env.SUPABASE_URL ? '✅ Configurada' : '❌ No configurada',
                    hasAnonKey: !!process.env.SUPABASE_ANON_KEY,
                    hasServiceKey: !!process.env.SUPABASE_SERVICE_ROLE_KEY
                }
            });
        }

        res.json({
            success: true,
            message: '✅ Conexión a Supabase exitosa',
            timestamp: new Date().toISOString(),
            config: {
                url: process.env.SUPABASE_URL ? '✅ Configurada' : '❌ No configurada',
                hasAnonKey: !!process.env.SUPABASE_ANON_KEY,
                hasServiceKey: !!process.env.SUPABASE_SERVICE_ROLE_KEY
            }
        });
    } catch (err) {
        res.status(500).json({
            success: false,
            error: 'Error en el servidor',
            details: err.message
        });
    }
});

// User Management API Endpoints
// NOTA: Todos estos endpoints requieren autenticación (aplicada globalmente)
// Los endpoints de creación/eliminación requieren rol de administrador

// Get all users (requiere autenticación, cualquier usuario puede ver la lista)
app.get('/api/users', requireRoles(['admin','administrador','programador','socio','auditor','auditor_senior'], 'USERS_ACCESS_DENIED', 'Acceso denegado a usuarios.'), async (req, res) => {
    try {
        // Usar service role para obtener todos los usuarios sin restricciones RLS
        const { data, error } = await supabase
            .from('users')
            .select('*');

        if (error) throw error;

        // Mapear full_name a name para compatibilidad con el frontend
        // Extraer team de raw_user_meta_data
        // Normalizar roles para consistencia
        const mappedData = data.map(user => ({
            ...user,
            name: user.full_name,
            role: (user.role || '').trim().toLowerCase(), // Normalizar rol
            team: user.raw_user_meta_data?.team || null // Extraer team de metadata
        }));

        console.log(`📋 Backend /api/users: ${mappedData.length} usuarios con roles normalizados`);
        res.json({ success: true, data: mappedData });
    } catch (error) {
        console.error('Error fetching users:', error);
        res.status(500).json({ success: false, error: 'Failed to fetch users' });
    }
});

// Get user by username
app.get('/api/users/:username', requireRoles(['admin','administrador','programador','socio','auditor','auditor_senior'], 'USERS_ACCESS_DENIED', 'Acceso denegado a usuarios.'), async (req, res) => {
    const username = req.params.username;
    try {
        const { data, error } = await supabase
            .from('users')
            .select('*')
            .eq('username', username)
            .single();

        if (error && error.code !== 'PGRST116') throw error; // Ignore no rows found error

        if (!data) {
            res.status(404).json({ success: false, error: 'User not found' });
        } else {
            // Mapear full_name a name para compatibilidad con el frontend
            const mappedData = { ...data, name: data.full_name };
            res.json({ success: true, data: mappedData });
        }

    } catch (error) {
        console.error('Error fetching user:', error);
        res.status(500).json({ success: false, error: 'Failed to fetch user' });
    }
});

// Create a new user (SOLO ADMINISTRADORES)
app.post('/api/users', requireAdmin, async (req, res) => {
    const { username, name, email, phone, role } = req.body;
    console.log('📝 Intentando crear usuario:', { username, name, email, role });
    try {
        // NOTA: Password no se guarda en la tabla users, solo en Supabase Auth
        const { data, error } = await supabase
            .from('users')
            .insert([{ username, full_name: name, email, phone, role }])
            .select();

        if (error) {
            console.error('❌ Error de Supabase al crear usuario:');
            console.error('   Mensaje:', error.message);
            console.error('   Código:', error.code);
            console.error('   Detalles:', error.details);
            console.error('   Hint:', error.hint);
            console.error('   Error completo:', JSON.stringify(error, null, 2));
            return res.status(500).json({
                success: false,
                error: error.message || 'Failed to create user',
                details: error.details,
                hint: error.hint
            });
        }

        console.log('✅ Usuario creado exitosamente:', data[0]);
        res.status(201).json({ success: true, data: data[0] });
    } catch (error) {
        console.error('❌ Error inesperado al crear usuario:', error);
        res.status(500).json({ success: false, error: error.message || 'Failed to create user' });
    }
});

// Update a user (SOLO ADMINISTRADORES)
app.put('/api/users/:username', requireAdmin, async (req, res) => {
    const username = req.params.username;
    const { name, email, phone, role } = req.body;
    try {
        // NOTA: Password no se guarda en la tabla users, solo en Supabase Auth
        const { data, error } = await supabase
            .from('users')
            .update({ full_name: name, email, phone, role })
            .eq('username', username)
            .select();

        if (error) {
            console.error('Error updating user:', error);
            return res.status(500).json({ success: false, error: error.message || 'Failed to update user' });
        }

        res.json({ success: true, data: data[0] });
    } catch (error) {
        console.error('Error updating user:', error);
        res.status(500).json({ success: false, error: error.message || 'Failed to update user' });
    }
});

// Delete a user (SOLO ADMINISTRADORES)
app.delete('/api/users/:username', requireAdmin, async (req, res) => {
    const username = req.params.username;
    try {
        const { data, error } = await supabase
            .from('users')
            .delete()
            .eq('username', username);

        if (error) throw error;

        res.json({ success: true, data: { message: 'User deleted' } });
    } catch (error) {
        console.error('Error deleting user:', error);
        res.status(500).json({ success: false, error: 'Failed to delete user' });
    }
});

// Get user password by ID (security message)
app.get('/api/users/:userId/password', requireAdmin, async (req, res) => {
    const { userId } = req.params;
    
    try {
        // Verificar que el solicitante sea administrador
        const authHeader = req.headers.authorization;
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            return res.status(401).json({ success: false, error: 'Token de autenticación requerido' });
        }

        const token = authHeader.substring(7);
        const { data: { user }, error: authError } = await supabase.auth.getUser(token);

        if (authError || !user) {
            return res.status(401).json({ success: false, error: 'Token inválido' });
        }

        // Obtener el rol del usuario desde la tabla users
        const { data: userProfile, error: profileError } = await supabase
            .from('users')
            .select('role')
            .eq('id', user.id)
            .single();

        if (profileError || !userProfile) {
            return res.status(403).json({ success: false, error: 'No se pudo verificar el rol del usuario' });
        }

        // Solo administradores pueden solicitar información de contraseñas
        if (!isAdminRole(userProfile.role)) {
            return res.status(403).json({ success: false, error: 'Solo administradores pueden acceder a esta información' });
        }

        // Obtener información del usuario solicitado
        const { data: targetUser, error: userError } = await supabase
            .from('users')
            .select('email, full_name')
            .eq('id', userId)
            .single();

        if (userError || !targetUser) {
            return res.status(404).json({ success: false, error: 'Usuario no encontrado' });
        }
        
        console.log(`🔒 Información de seguridad solicitada para usuario ${userId} por admin ${user.id}`);
        
        // Mensaje de seguridad - no retornar contraseñas reales
        res.json({ 
            success: true, 
            securityMessage: '🔒 CONTRASEÑAS PROTEGIDAS',
            password: '••••••••',
            note: 'Por seguridad, las contraseñas están hasheadas y no pueden ser vistas. Usa el botón de restablecer contraseña para asignar una nueva.',
            user: {
                id: userId,
                email: targetUser.email,
                name: targetUser.full_name
            },
            securityInfo: {
                hashing: 'bcrypt',
                storage: 'Supabase Auth (seguro)',
                access: 'Solo restablecimiento permitido',
                recommendation: 'Usa restablecimiento de contraseña en lugar de recuperación'
            }
        });

    } catch (error) {
        console.error('Error obteniendo información de seguridad de usuario:', error);
        res.status(500).json({ success: false, error: 'Error interno del servidor' });
    }
});

// Reset user password (SOLO ADMINISTRADORES)
app.post('/api/users/:userId/reset-password', requireAdmin, async (req, res) => {
    const { userId } = req.params;
    const { newPassword } = req.body;
    
    try {
        // Validar que se proporcionó una nueva contraseña
        if (!newPassword || newPassword.length < 6) {
            return res.status(400).json({ 
                success: false, 
                error: 'La contraseña debe tener al menos 6 caracteres' 
            });
        }
        
        // El middleware requireAdmin ya verificó que es administrador
        // req.user contiene la información del usuario autenticado

        // Obtener información del usuario objetivo
        const { data: targetUser, error: userError } = await supabase
            .from('users')
            .select('email, full_name')
            .eq('id', userId)
            .single();

        if (userError || !targetUser) {
            return res.status(404).json({ success: false, error: 'Usuario no encontrado' });
        }

        // Restablecer contraseña en Supabase Auth
        const { error: resetError } = await supabase.auth.admin.updateUserById(
            userId,
            { password: newPassword }
        );

        if (resetError) {
            console.error('❌ Error restableciendo contraseña:', resetError);
            return res.status(500).json({ 
                success: false, 
                error: 'No se pudo restablecer la contraseña' 
            });
        }
        
        console.log(`🔐 Contraseña restablecida para usuario ${userId} (${targetUser.email}) por admin ${req.user.id}`);
        console.log('💡 Notificación por correo: manejada por EmailJS en el frontend');
        
        res.json({ 
            success: true, 
            message: `Contraseña restablecida correctamente para ${targetUser.full_name || targetUser.email}`,
            user: {
                id: userId,
                email: targetUser.email,
                name: targetUser.full_name
            },
            emailSent: false
        });

    } catch (error) {
        console.error('Error restableciendo contraseña:', error);
        res.status(500).json({ success: false, error: 'Error interno del servidor' });
    }
});

// ============================================
// ENTITIES API ENDPOINTS
// ============================================

// Get all entities
app.get('/api/entities', async (req, res) => {
    try {
        const requester = getRequester(req);
        const { data, error } = await supabase
            .from('entities')
            .select('*')
            .order('created_at', { ascending: false });

        if (error) throw error;
        let entities = Array.isArray(data) ? data : [];
        // Rol cliente: solo entidades asignadas (directo por entidad o por compromisos asignados)
        if (needsClientFilter(requester.role)) {
            entities = await filterEntitiesForClient(entities, requester.id);
        }
        res.json({ success: true, data: entities });
    } catch (error) {
        console.error('Error fetching entities:', error);
        res.status(500).json({ success: false, error: 'Failed to fetch entities' });
    }
});

// Get entity by ID
app.get('/api/entities/:id', async (req, res) => {
    const id = req.params.id;
    try {
        const requester = getRequester(req);
        const { data, error } = await supabase
            .from('entities')
            .select('*')
            .eq('id', id)
            .single();

        if (error && error.code !== 'PGRST116') throw error;

        if (!data) {
            return res.status(404).json({ success: false, error: 'Entity not found' });
        }
        if (needsClientFilter(requester.role)) {
            const allowed = await filterEntitiesForClient([data], requester.id);
            if (!allowed.length) {
                return res.status(403).json({ success: false, error: 'Acceso denegado: entidad no asignada al cliente' });
            }
        }
        res.json({ success: true, data });
    } catch (error) {
        console.error('Error fetching entity:', error);
        res.status(500).json({ success: false, error: 'Failed to fetch entity' });
    }
});

// Resuelve los clientes asignados a una entidad.
// Los clientes pueden vivir en la columna jsonb `clients` de `entities`
// (array de user IDs) y/o en `entity_users` con role = 'cliente'.
async function resolveEntityClients(entityRef) {
    if (!entityRef) return [];

    // Buscar la entidad por id (uuid) o por la columna entity_id (texto tipo ENT_...)
    let entity = null;
    const { data: byId, error: byIdError } = await supabase
        .from('entities')
        .select('id, entity_id, clients')
        .eq('id', entityRef)
        .maybeSingle();

    if (byIdError && byIdError.code !== 'PGRST116') {
        // Puede fallar si entityRef no es un uuid válido; intentamos por entity_id
        const { data: byCode } = await supabase
            .from('entities')
            .select('id, entity_id, clients')
            .eq('entity_id', entityRef)
            .maybeSingle();
        entity = byCode;
    } else {
        entity = byId;
        if (!entity) {
            const { data: byCode } = await supabase
                .from('entities')
                .select('id, entity_id, clients')
                .eq('entity_id', entityRef)
                .maybeSingle();
            entity = byCode;
        }
    }

    const userIds = new Set();

    // Fuente 1: columna clients (jsonb) de la entidad
    if (entity && entity.clients) {
        let raw = entity.clients;
        if (typeof raw === 'string') {
            try { raw = JSON.parse(raw); } catch { raw = [raw]; }
        }
        if (!Array.isArray(raw)) raw = [raw];
        raw.forEach(item => {
            const uid = item?.id || item?.user_id || item;
            if (uid) userIds.add(String(uid));
        });
    }

    // Fuente 2: entity_users con rol 'cliente'
    if (entity) {
        const { data: assignments, error: assignError } = await supabase
            .from('entity_users')
            .select('user_id')
            .eq('entity_id', entity.id)
            .eq('role', 'cliente');

        if (!assignError && assignments) {
            assignments.forEach(a => a.user_id && userIds.add(String(a.user_id)));
        }
    }

    if (userIds.size === 0) return [];

    const { data: users, error: usersError } = await supabase
        .from('users')
        .select('id, email, full_name')
        .in('id', [...userIds]);

    if (usersError) throw usersError;

    return (users || []).map(u => ({
        id: u.id,
        name: u.full_name || u.email || 'Sin nombre',
        email: u.email || null
    }));
}


// ============================================
// VISIBILIDAD POR ROL (CLIENTE) - CENTRALIZADO BACKEND
// - cliente: solo ve entidades/compromisos asignados
// - administrador/auditor/auditor_senior/socio: acceso amplio, sin filtro
// - Asignación directa por compromiso: commitments.clients / assigned_client_ids (y variantes)
// Las funciones de rol viven en la sección "ROLES CANÓNICOS" al inicio del archivo.
// ============================================
function parseIdCollection(value) {
    if (value == null) return [];
    let raw = value;
    if (typeof raw === 'string') {
        const trimmed = raw.trim();
        if (!trimmed) return [];
        try { raw = JSON.parse(trimmed); }
        catch (_) { raw = trimmed.split(',').map(s => s.trim()).filter(Boolean); }
    }
    if (!Array.isArray(raw)) raw = [raw];
    return raw.map(item => {
        if (item == null) return null;
        if (typeof item === 'string' || typeof item === 'number') return String(item);
        if (typeof item === 'object') return String(item.id || item.user_id || item.client_id || item.value || '');
        return null;
    }).map(v => (v == null ? '' : String(v).trim())).filter(Boolean);
}
function extractAssignedClientIds(record) {
    if (!record || typeof record !== 'object') return [];
    const candidates = [
        record.clients,
        record.assigned_client_ids,
        record.assigned_clients,
        record.client_ids,
        record.clientes,
        record.assignedClientIds,
        record.assignedClients
    ];
    const ids = new Set();
    candidates.forEach(c => parseIdCollection(c).forEach(id => ids.add(String(id))));
    ['client_id', 'cliente_id', 'assigned_client_id'].forEach(k => {
        const v = record[k];
        if (v != null && String(v).trim()) ids.add(String(v).trim());
    });
    return [...ids];
}
function isRecordAssignedToClient(record, userId) {
    if (!userId) return false;
    return extractAssignedClientIds(record).includes(String(userId));
}
function getRequester(req) {
    // Identidad verificada por authenticateToken: nunca cabeceras del cliente.
    const profile = req?.user?.profile || {};
    const role = canonicalRoleName(req?.user?.role || profile.role || '');
    const id = getAuthenticatedUserId(req);
    return {
        id,
        role,
        username: profile.username || req?.user?.username || null,
        name: profile.full_name || profile.name || req?.user?.name || null,
        email: req?.user?.email || profile.email || null
    };
}
async function fetchClientAssignedEntityIds(userId) {
    const ids = new Set();
    if (!userId) return ids;
    try {
        const { data, error } = await supabase
            .from('entity_users')
            .select('entity_id')
            .eq('user_id', userId)
            .eq('role', 'cliente');
        if (!error && Array.isArray(data)) {
            data.forEach(r => { if (r && r.entity_id != null) ids.add(String(r.entity_id)); });
        }
    } catch (_) { /* noop */ }
    return ids;
}
async function fetchAllCommitmentsForVisibility() {
    try {
        const { data, error } = await supabase.from('commitments').select('*');
        if (error || !Array.isArray(data)) return [];
        return data;
    } catch (_) {
        return [];
    }
}
function filterCommitmentsForClient(commitments, userId) {
    const list = Array.isArray(commitments) ? commitments : [];
    if (!userId) return [];
    return list.filter(c => isRecordAssignedToClient(c, userId));
}
function collectCommitmentEntityRefs(commitments) {
    const refs = new Set();
    (commitments || []).forEach(c => {
        if (!c) return;
        [c.entity_id, c.entity, c.entityId, c.entity_uuid, c.entity_ref].forEach(v => {
            if (v != null && String(v).trim()) refs.add(String(v).trim());
        });
    });
    return refs;
}
function entityMatchesRefs(entity, refs) {
    if (!entity || !refs || refs.size === 0) return false;
    return [entity?.id, entity?.entity_id, entity?.uuid, entity?.code].some(v => v != null && refs.has(String(v).trim()));
}
async function filterEntitiesForClient(entities, userId) {
    const list = Array.isArray(entities) ? entities : [];
    if (!userId) return [];
    const [assignedEntityIds, allCommitments] = await Promise.all([
        fetchClientAssignedEntityIds(userId),
        fetchAllCommitmentsForVisibility()
    ]);
    const assignedCommitments = filterCommitmentsForClient(allCommitments, userId);
    const commitmentEntityRefs = collectCommitmentEntityRefs(assignedCommitments);
    return list.filter(entity => {
        const entityId = entity?.id != null ? String(entity.id) : null;
        const entityCode = entity?.entity_id != null ? String(entity.entity_id) : null;
        if (entityId && assignedEntityIds.has(entityId)) return true;
        if (entityCode && assignedEntityIds.has(entityCode)) return true;
        if (isRecordAssignedToClient(entity, userId)) return true; // fallback por entidad
        if (entityMatchesRefs(entity, commitmentEntityRefs)) return true; // por compromiso asignado directamente
        return false;
    });
}
async function canClientAccessEntity(userId, entityId) {
    if (!userId || !entityId) return false;
    // Try fetch entity record to evaluate by refs/id
    let entity = null;
    try {
        const { data } = await supabase.from('entities').select('*').eq('id', entityId).maybeSingle();
        entity = data || null;
        if (!entity) {
            const { data: byCode } = await supabase.from('entities').select('*').eq('entity_id', entityId).maybeSingle();
            entity = byCode || null;
        }
    } catch (_) { /* noop */ }
    const entities = entity ? [entity] : [{ id: entityId, entity_id: entityId }];
    const allowed = await filterEntitiesForClient(entities, userId);
    return allowed.length > 0;
}
async function canClientAccessCommitment(userId, commitmentId) {
    if (!userId || !commitmentId) return false;
    try {
        const { data, error } = await supabase.from('commitments').select('*').eq('id', commitmentId).maybeSingle();
        if (error || !data) return false;
        return isRecordAssignedToClient(data, userId);
    } catch (_) {
        return false;
    }
}

// Get clients assigned to an entity
app.get('/api/entities/:id/clients', async (req, res) => {
    try {
        const requester = getRequester(req);
        if (needsClientFilter(requester.role)) {
            const allowed = await canClientAccessEntity(requester.id, req.params.id);
            if (!allowed) {
                return res.status(403).json({ success: false, error: 'Acceso denegado: entidad no asignada al cliente' });
            }
        }
        const clients = await resolveEntityClients(req.params.id);
        res.json({ success: true, data: clients });
    } catch (error) {
        console.error('Error fetching entity clients:', error);
        res.status(500).json({ success: false, error: 'Failed to fetch entity clients' });
    }
});

// Create a new entity (REQUIERE ROL DE EDITOR: socio, admin, auditor, auditor senior)
app.post('/api/entities', requireEditor, async (req, res) => {
    const body = req.body || {};
    const {
        name,
        entity_id,
        description,
        status = 'activa',
        country = null,
        address = null,
        email = null,
        phone = null,
        nit = null,
        business_name = null,
        organization_type = null,
        project_type = null,
        is_group = false,
        relationship_type = 'none',
        parent_id = null,
        metadata = null,
        created_by = null,
        auditors = [],
        clients = []
    } = body;

    const payload = {
        name,
        entity_id: entity_id || null,
        description: description || null,
        status: status || 'activa',
        country,
        address,
        email,
        phone,
        nit,
        business_name,
        organization_type,
        project_type,
        is_group: normalizeBoolean(is_group),
        relationship_type: relationship_type || 'none',
        parent_id: parent_id || null,
        metadata,
        created_by: created_by || null
    };

    if (!payload.name) {
        return res.status(400).json({ success: false, error: 'El nombre de la entidad es obligatorio' });
    }

    if (!payload.metadata) {
        payload.metadata = {
            country,
            address,
            email,
            phone,
            nit,
            business_name,
            organization_type,
            project_type,
            es_grupo: payload.is_group,
            relationship_type: payload.relationship_type,
            parent_id: payload.parent_id
        };
    }

    if (!payload.created_by) {
        delete payload.created_by;
    }

    const auditorIds = parseIdList(auditors);
    const clientIds = parseIdList(clients);

    try {
        const { data, error } = await supabase
            .from('entities')
            .insert([payload])
            .select();

        if (error) throw error;

        const createdEntity = data?.[0];
        if (!createdEntity) {
            return res.status(500).json({ success: false, error: 'Entidad creada sin datos de retorno' });
        }

        const assignments = [
            ...auditorIds.map(userId => ({ entity_id: createdEntity.id, user_id: userId, role: 'auditor' })),
            ...clientIds.map(userId => ({ entity_id: createdEntity.id, user_id: userId, role: 'cliente' }))
        ];

        if (assignments.length) {
            const { error: assignmentsError } = await supabase
                .from('entity_users')
                .insert(assignments);

            if (assignmentsError) throw assignmentsError;
        }

        res.status(201).json({
            success: true,
            data: {
                ...createdEntity,
                assigned_auditors: auditorIds,
                assigned_clients: clientIds
            }
        });
    } catch (error) {
        console.error('Error creating entity:', error);
        res.status(500).json({ success: false, error: 'Failed to create entity', details: error.message });
    }
});

// Update an entity (REQUIERE ROL DE EDITOR)
app.put('/api/entities/:id', requireEditor, async (req, res) => {
    const id = req.params.id;
    const body = req.body || {};
    const {
        name,
        entity_id,
        description,
        status,
        country,
        address,
        email,
        phone,
        nit,
        business_name,
        organization_type,
        project_type,
        is_group,
        relationship_type,
        parent_id,
        metadata,
        auditors = [],
        clients = []
    } = body;

    const updates = {};
    if (name !== undefined) updates.name = name;
    if (entity_id !== undefined) updates.entity_id = entity_id;
    if (description !== undefined) updates.description = description;
    if (status !== undefined) updates.status = status;
    if (country !== undefined) updates.country = country;
    if (address !== undefined) updates.address = address;
    if (email !== undefined) updates.email = email;
    if (phone !== undefined) updates.phone = phone;
    if (nit !== undefined) updates.nit = nit;
    if (business_name !== undefined) updates.business_name = business_name;
    if (organization_type !== undefined) updates.organization_type = organization_type;
    if (project_type !== undefined) updates.project_type = project_type;
    if (is_group !== undefined) updates.is_group = normalizeBoolean(is_group);
    if (relationship_type !== undefined) updates.relationship_type = relationship_type;
    if (parent_id !== undefined) updates.parent_id = parent_id;

    if (metadata !== undefined) {
        updates.metadata = metadata;
    } else {
        updates.metadata = {
            country: country ?? null,
            address: address ?? null,
            email: email ?? null,
            phone: phone ?? null,
            nit: nit ?? null,
            business_name: business_name ?? null,
            organization_type: organization_type ?? null,
            project_type: project_type ?? null,
            es_grupo: is_group ?? null,
            relationship_type: relationship_type ?? null,
            parent_id: parent_id ?? null
        };
    }

    const auditorIds = parseIdList(auditors);
    const clientIds = parseIdList(clients);

    try {
        const { data, error } = await supabase
            .from('entities')
            .update(updates)
            .eq('id', id)
            .select();

        if (error) throw error;

        const updatedEntity = data?.[0];
        if (!updatedEntity) {
            return res.status(404).json({ success: false, error: 'Entity not found' });
        }

        // Eliminar asignaciones anteriores de auditores y clientes
        const { error: deleteAssignmentsError } = await supabase
            .from('entity_users')
            .delete()
            .eq('entity_id', id)
            .in('role', ['auditor', 'cliente']);

        if (deleteAssignmentsError) throw deleteAssignmentsError;

        const assignments = [
            ...auditorIds.map(userId => ({ entity_id: id, user_id: userId, role: 'auditor' })),
            ...clientIds.map(userId => ({ entity_id: id, user_id: userId, role: 'cliente' }))
        ];

        if (assignments.length) {
            const { error: insertAssignmentsError } = await supabase
                .from('entity_users')
                .insert(assignments);

            if (insertAssignmentsError) throw insertAssignmentsError;
        }

        res.json({
            success: true,
            data: {
                ...updatedEntity,
                assigned_auditors: auditorIds,
                assigned_clients: clientIds
            }
        });
    } catch (error) {
        console.error('Error updating entity:', error);
        res.status(500).json({ success: false, error: 'Failed to update entity', details: error.message });
    }
});

// Delete an entity (ESCRITURA DESTRUCTIVA: SOLO ADMINISTRADORES)
// Elimina en cascada todos los datos relacionados (compromisos, datasets,
// subcarpetas, consultas, observaciones, etc.) antes de borrar la entidad,
// para no violar las llaves foráneas (p.ej. subcarpetas_entity_id_fkey).
app.delete('/api/entities/:id', requireDestructive, async (req, res) => {
    const id = req.params.id;
    try {
        // Resolver la entidad por id (uuid) o por entity_id (texto tipo ENT_...)
        const { data: byId } = await supabase
            .from('entities')
            .select('id, entity_id, name')
            .eq('id', id)
            .maybeSingle();

        let entity = byId;
        if (!entity) {
            const { data: byCode } = await supabase
                .from('entities')
                .select('id, entity_id, name')
                .eq('entity_id', id)
                .maybeSingle();
            entity = byCode;
        }

        if (!entity) {
            return res.status(404).json({ success: false, error: 'Entidad no encontrada' });
        }

        // Las tablas hijas guardan el contexto como uuid (entities.id) o como
        // texto (entities.entity_id); cubrimos ambos valores.
        const entityKeys = [...new Set([entity.id, entity.entity_id].filter(Boolean))];

        const warn = (label, error) =>
            console.warn(`⚠️ Cascada entidad ${entity.id} - ${label}:`, error?.message || error);

        // SELECT/DELETE tolerantes a errores: si la tabla o columna no existe,
        // o el tipo no coincide (uuid vs texto), se loguea y se continúa.
        const selectWhereEq = async (table, columns, column, value) => {
            try {
                const { data, error } = await supabase.from(table).select(columns).eq(column, value);
                if (error) { warn(`${table} where ${column}=${value} (select)`, error); return []; }
                return data || [];
            } catch (err) { warn(`${table} where ${column}=${value} (select)`, err); return []; }
        };

        const deleteWhereEq = async (table, column, value) => {
            try {
                const { error } = await supabase.from(table).delete().eq(column, value);
                if (error) warn(`${table} where ${column}=${value}`, error);
            } catch (err) { warn(`${table} where ${column}=${value}`, err); }
        };

        const deleteWhereIn = async (table, column, values) => {
            if (!values?.length) return;
            try {
                const { error } = await supabase.from(table).delete().in(column, values);
                if (error) warn(`${table} where ${column} IN (${values.length} valores)`, error);
            } catch (err) { warn(`${table} where ${column} IN (${values.length} valores)`, err); }
        };

        // 1. Compromisos de la entidad (columnas entity_id y entity)
        const commitmentIds = new Set();
        for (const key of entityKeys) {
            for (const r of await selectWhereEq('commitments', 'id', 'entity_id', key)) commitmentIds.add(r.id);
            for (const r of await selectWhereEq('commitments', 'id', 'entity', key)) commitmentIds.add(r.id);
        }
        const commitmentIdList = [...commitmentIds];
        const deleteByEntity = (table, column = 'entity_id') =>
            Promise.all(entityKeys.map(key => deleteWhereEq(table, column, key)));
        const deleteByCommitments = (table, column = 'commitment_id') =>
            deleteWhereIn(table, column, commitmentIdList);

        // 2. Datasets de la entidad o de sus compromisos, con toda su cascada
        const datasetIds = new Set();
        for (const key of entityKeys) {
            for (const r of await selectWhereEq('conjuntos_datos', 'id', 'entity_id', key)) datasetIds.add(r.id);
        }
        for (const cid of commitmentIdList) {
            for (const r of await selectWhereEq('conjuntos_datos', 'id', 'commitment_id', cid)) datasetIds.add(r.id);
        }

        for (const datasetId of datasetIds) {
            const result = await deleteDatasetCascade(datasetId);
            if (!result.success) {
                return res.status(500).json({
                    success: false,
                    error: `Error eliminando datos del dataset ${datasetId}: ${result.error.message}`
                });
            }
        }

        // 3. Registros ligados por contexto (entity_id / commitment_id) aunque
        // no estén asociados a un dataset. Orden: hijas antes que padres.

        // ledger_integrity_rows -> ledger_integrity_runs (run_id)
        const runIds = new Set();
        for (const key of entityKeys) {
            for (const r of await selectWhereEq('ledger_integrity_runs', 'id', 'entity_id', key)) runIds.add(r.id);
        }
        for (const cid of commitmentIdList) {
            for (const r of await selectWhereEq('ledger_integrity_runs', 'id', 'commitment_id', cid)) runIds.add(r.id);
        }
        await deleteWhereIn('ledger_integrity_rows', 'run_id', [...runIds]);
        await deleteByEntity('ledger_integrity_rows');
        await deleteByCommitments('ledger_integrity_rows');
        await deleteByEntity('ledger_integrity_runs');
        await deleteByCommitments('ledger_integrity_runs');

        // consulta_envios -> consultas (consulta_id)
        const consultaIds = new Set();
        for (const key of entityKeys) {
            for (const r of await selectWhereEq('consultas', 'id', 'entity_id', key)) consultaIds.add(r.id);
        }
        for (const cid of commitmentIdList) {
            for (const r of await selectWhereEq('consultas', 'id', 'commitment_id', cid)) consultaIds.add(r.id);
        }
        await deleteWhereIn('consulta_envios', 'consulta_id', [...consultaIds]);
        await deleteByEntity('consultas');
        await deleteByCommitments('consultas');

        // subdocumentos -> subcarpetas (parent_folder_id)
        const subfolderIds = new Set();
        for (const key of entityKeys) {
            for (const r of await selectWhereEq('subcarpetas', 'id', 'entity_id', key)) subfolderIds.add(r.id);
        }
        for (const cid of commitmentIdList) {
            for (const r of await selectWhereEq('subcarpetas', 'id', 'commitment_id', cid)) subfolderIds.add(r.id);
        }
        await deleteWhereIn('subdocumentos', 'parent_folder_id', [...subfolderIds]);
        await deleteByEntity('subdocumentos');
        await deleteByCommitments('subdocumentos');
        // Subcarpetas hijas (parent_folder_id) antes que las carpetas del contexto
        await deleteWhereIn('subcarpetas', 'parent_folder_id', [...subfolderIds]);
        await deleteByEntity('subcarpetas');
        await deleteByCommitments('subcarpetas');

        // Tablas que solo cuelgan del contexto
        await deleteByEntity('observaciones');
        await deleteByCommitments('observaciones');
        await deleteByEntity('account_assignments');
        await deleteByCommitments('account_assignments');
        await deleteByEntity('cuentas_contables');
        await deleteByCommitments('cuentas_contables');
        await deleteByEntity('form_responses');
        await deleteByCommitments('form_responses');

        // 4. Compromisos, asignaciones de usuarios y finalmente la entidad
        await deleteWhereIn('commitments', 'id', commitmentIdList);
        for (const key of entityKeys) {
            await deleteWhereEq('commitments', 'entity_id', key);
            await deleteWhereEq('commitments', 'entity', key);
        }
        await deleteByEntity('entity_users');

        const { error: entityDeleteError } = await supabase
            .from('entities')
            .delete()
            .eq('id', entity.id);

        if (entityDeleteError) {
            console.error('Error eliminando entidad tras cascada:', entityDeleteError);
            return res.status(500).json({
                success: false,
                error: `No se pudo eliminar la entidad: ${entityDeleteError.message}`,
                details: entityDeleteError.details || null
            });
        }

        console.log(`✅ Entidad ${entity.id} (${entity.name}) eliminada en cascada: ${commitmentIdList.length} compromisos, ${datasetIds.size} datasets`);
        res.json({
            success: true,
            data: {
                message: 'Entity deleted',
                deletedEntity: { id: entity.id, name: entity.name },
                deletedCommitments: commitmentIdList.length,
                deletedDatasets: datasetIds.size
            }
        });
    } catch (error) {
        console.error('Error deleting entity:', error);
        res.status(500).json({ success: false, error: 'Failed to delete entity' });
    }
});

// ============================================
// COMMITMENTS API ENDPOINTS
// ============================================

// Get all commitments
app.get('/api/commitments', async (req, res) => {
    try {
        const requester = getRequester(req);
        const { data, error } = await supabase
            .from('commitments')
            .select(`
                *,
                entities (
                    id,
                    name,
                    entity_id
                )
            `)
            .order('created_at', { ascending: false });

        if (error) throw error;
        let commitments = Array.isArray(data) ? data : [];
        // Regla principal: asignación directa por compromiso (clients / assigned_client_ids)
        if (needsClientFilter(requester.role)) {
            commitments = filterCommitmentsForClient(commitments, requester.id);
        }
        res.json({ success: true, data: commitments });
    } catch (error) {
        console.error('Error fetching commitments:', error);
        res.status(500).json({ success: false, error: 'Failed to fetch commitments' });
    }
});

// Get commitment by ID
app.get('/api/commitments/:id', async (req, res) => {
    const id = req.params.id;
    try {
        const requester = getRequester(req);
        const { data, error } = await supabase
            .from('commitments')
            .select(`
                *,
                entities (
                    id,
                    name,
                    entity_id
                )
            `)
            .eq('id', id)
            .single();

        if (error && error.code !== 'PGRST116') throw error;

        if (!data) {
            return res.status(404).json({ success: false, error: 'Commitment not found' });
        }
        if (needsClientFilter(requester.role) && !isRecordAssignedToClient(data, requester.id)) {
            return res.status(403).json({ success: false, error: 'Acceso denegado: compromiso no asignado al cliente' });
        }
        res.json({ success: true, data });
    } catch (error) {
        console.error('Error fetching commitment:', error);
        res.status(500).json({ success: false, error: 'Failed to fetch commitment' });
    }
});

// Get commitments by entity
app.get('/api/commitments/entity/:entityId', async (req, res) => {
    const entityId = req.params.entityId;
    try {
        const requester = getRequester(req);
        if (needsClientFilter(requester.role)) {
            const allowedEntity = await canClientAccessEntity(requester.id, entityId);
            if (!allowedEntity) {
                return res.status(403).json({ success: false, error: 'Acceso denegado: entidad no asignada al cliente' });
            }
        }
        const { data, error } = await supabase
            .from('commitments')
            .select('*')
            .eq('entity_id', entityId)
            .order('created_at', { ascending: false });

        if (error) throw error;
        let commitments = Array.isArray(data) ? data : [];
        if (needsClientFilter(requester.role)) {
            // Regla principal: asignación directa por compromiso
            commitments = filterCommitmentsForClient(commitments, requester.id);
        }
        res.json({ success: true, data: commitments });
    } catch (error) {
        console.error('Error fetching commitments by entity:', error);
        res.status(500).json({ success: false, error: 'Failed to fetch commitments' });
    }
});

// Get active datasets of an entity with detected period years (para columnas comparativas en Cuentas)
app.get('/api/entities/:entityId/dataset-years', async (req, res) => {
    try {
        const entityId = req.params.entityId;
        const requester = getRequester(req);
        const userId = requester.id;

        if (!userId) {
            return res.status(401).json({ success: false, error: 'Usuario no autenticado' });
        }
        // dataset-years access guard for client
        if (needsClientFilter(requester.role)) {
            const allowedEntity = await canClientAccessEntity(requester.id, entityId);
            if (!allowedEntity) {
                return res.status(403).json({ success: false, error: 'Acceso denegado: entidad no asignada al cliente' });
            }
        }

        const { data: datasets, error } = await supabase
            .from('conjuntos_datos')
            .select('id, nombre, commitment_id, fecha_importacion, data')
            .eq('entity_id', entityId)
            .eq('is_active', true);

        if (error) throw error;

        const commitmentIds = [...new Set((datasets || []).map(d => d.commitment_id).filter(Boolean))];
        const commitmentNames = {};
        if (commitmentIds.length) {
            const { data: commitments } = await supabase
                .from('commitments')
                .select('id, name')
                .in('id', commitmentIds);
            (commitments || []).forEach(c => { commitmentNames[c.id] = c.name; });
        }

        // Convierte serial de Excel a año (epoch 1/1/1900 con ajuste del bug de Excel)
        const serialToYear = (serial) => {
            if (typeof serial !== 'number' || isNaN(serial)) return null;
            const date = new Date(new Date(1900, 0, 1).getTime() + (serial - 2) * 86400000);
            const year = date.getFullYear();
            return (year >= 1990 && year <= 2100) ? String(year) : null;
        };

        const detectYears = (dataset) => {
            const found = new Set();
            const sheets = dataset?.data?.sheets || [];
            sheets.forEach(sheet => {
                (sheet?.columns || []).forEach(header => {
                    let year = null;
                    if (typeof header === 'number') {
                        year = serialToYear(header);
                    } else {
                        const m = String(header || '').match(/\d{1,2}\/\d{1,2}\/(20\d{2})/) || String(header || '').match(/\b(20\d{2})\b/);
                        if (m) year = m[1];
                    }
                    if (year) found.add(year);
                });
            });
            const sorted = [...found].sort();
            const current = sorted.length ? sorted[sorted.length - 1] : null;
            const previous = sorted.length > 1
                ? sorted[sorted.length - 2]
                : (current ? String(parseInt(current, 10) - 1) : null);
            return { current, previous };
        };

        const result = (datasets || []).map(d => ({
            datasetId: d.id,
            nombre: d.nombre,
            commitmentId: d.commitment_id || null,
            commitmentName: commitmentNames[d.commitment_id] || null,
            years: detectYears(d)
        }));

        res.json({ success: true, data: result });
    } catch (error) {
        console.error('Error en /api/entities/:entityId/dataset-years:', error);
        res.status(500).json({ success: false, error: 'Error obteniendo años de datasets' });
    }
});

// Create a new commitment (REQUIERE ROL DE EDITOR)
app.post('/api/commitments', requireEditor, requireNonClientForCommitmentMutation, async (req, res) => {
    const {
        name,
        description,
        start_date,
        end_date,
        status,
        entity_id,
        review_year,
        currency,
        project_type,
        review_type,
        budget_hours,
        budget_amount,
        preparer_id,
        preparer,
        reviewer_id,
        reviewer,
        team_id,
        user_id
    } = req.body;
    
    console.log('🔍 POST /api/commitments - Datos recibidos:', {
        name,
        description,
        start_date,
        end_date,
        status,
        entity_id,
        review_year,
        currency,
        project_type,
        review_type,
        budget_hours,
        budget_amount,
        preparer_id,
        preparer,
        reviewer_id,
        reviewer,
        team_id,
        user_id
    });
    
    try {
        const normalizedEntityId = entity_id ?? null;

        // Asignación de clientes (fuente de verdad para visibilidad por compromiso)
        const rawClientIds = (req.body && (req.body.clients ?? req.body.assigned_client_ids ?? req.body.assignedClients ?? req.body.client_ids ?? req.body.clientes)) ?? null;
        let assignedClientIds = parseIdCollection(rawClientIds);
        const singleClientId = req.body?.client_id || req.body?.cliente_id || null;
        if (singleClientId && !assignedClientIds.includes(String(singleClientId))) assignedClientIds.push(String(singleClientId));
        if (assignedClientIds.length > 0) {
            const { data: validUsers, error: validUsersErr } = await supabase.from('users').select('id, role').in('id', assignedClientIds);
            if (validUsersErr) throw validUsersErr;
            const validIds = new Set((validUsers || []).map(u => String(u.id)));
            const invalid = assignedClientIds.filter(id => !validIds.has(String(id)));
            if (invalid.length) {
                return res.status(400).json({ success: false, error: 'IDs de cliente inválidos en asignación de compromiso', invalidClientIds: invalid });
            }
        }

        const insertData = {
            name,
            description,
            start_date,
            end_date,
            status,
            entity_id: normalizedEntityId,
            entity: normalizedEntityId,
            review_year,
            currency,
            project_type,
            review_type
        };
        
        // Agregar campos opcionales si existen
        if (budget_hours !== undefined && budget_hours !== null) insertData.budget_hours = budget_hours;
        if (budget_amount !== undefined && budget_amount !== null) insertData.budget_amount = budget_amount;
        // Guardar preparador/revisor aunque el _id sea null (asignación de equipo)
        if (preparer_id || preparer) {
            insertData.preparer_id = preparer_id ?? null;
            insertData.preparer = preparer ?? null;
        }
        if (reviewer_id || reviewer) {
            insertData.reviewer_id = reviewer_id ?? null;
            insertData.reviewer = reviewer ?? null;
        }
        if (team_id) {
            insertData.team_id = team_id;
        }
        if (user_id) {
            insertData.user_id = user_id;
            console.log('✅ Agregando user_id:', user_id);
        } else {
            console.warn('⚠️ No se recibió user_id');
        }
        
        // Persistir asignación directa si columnas existen (migración agrega clients/assigned_client_ids)
        insertData.clients = Array.isArray(assignedClientIds) ? assignedClientIds : [];
        insertData.assigned_client_ids = Array.isArray(assignedClientIds) ? assignedClientIds : [];

        let { data, error } = await supabase
            .from('commitments')
            .insert([insertData])
            .select();
        // Compatibilidad si la migración aún no se ejecutó: reintentar sin columnas nuevas
        if (error && /clients|assigned_client_ids/i.test(error.message || '')) {
            const fallback = { ...insertData };
            delete fallback.clients;
            delete fallback.assigned_client_ids;
            ({ data, error } = await supabase.from('commitments').insert([fallback]).select());
        }

        if (error) throw error;
        res.status(201).json({ success: true, data: data[0] });
    } catch (error) {
        console.error('Error creating commitment:', error);
        res.status(500).json({ success: false, error: 'Failed to create commitment' });
    }
});

// Update a commitment (REQUIERE ROL DE EDITOR)
app.put('/api/commitments/:id', requireEditor, requireNonClientForCommitmentMutation, async (req, res) => {
    const id = req.params.id;
    const {
        name,
        description,
        start_date,
        end_date,
        status,
        entity_id,
        review_year,
        currency,
        project_type,
        review_type,
        budget_hours,
        budget_amount,
        preparer_id,
        preparer,
        reviewer_id,
        reviewer,
        team_id
    } = req.body;
    
    console.log('🔍 PUT /api/commitments/:id - Datos recibidos:', {
        id,
        name,
        description,
        start_date,
        end_date,
        status,
        entity_id,
        review_year,
        currency,
        project_type,
        review_type,
        budget_hours,
        budget_amount,
        preparer_id,
        preparer,
        reviewer_id,
        reviewer,
        team_id
    });
    
    try {
        // Asignación de clientes (visibilidad por compromiso)
        const hasClientAssignmentField = req.body && (
            Object.prototype.hasOwnProperty.call(req.body, 'clients') ||
            Object.prototype.hasOwnProperty.call(req.body, 'assigned_client_ids') ||
            Object.prototype.hasOwnProperty.call(req.body, 'assignedClients') ||
            Object.prototype.hasOwnProperty.call(req.body, 'client_ids') ||
            Object.prototype.hasOwnProperty.call(req.body, 'clientes') ||
            Object.prototype.hasOwnProperty.call(req.body, 'client_id') ||
            Object.prototype.hasOwnProperty.call(req.body, 'cliente_id')
        );
        let assignedClientIds = null;
        if (hasClientAssignmentField) {
            const rawClientIds = (req.body && (req.body.clients ?? req.body.assigned_client_ids ?? req.body.assignedClients ?? req.body.client_ids ?? req.body.clientes)) ?? [];
            assignedClientIds = parseIdCollection(rawClientIds);
            const singleClientId = req.body?.client_id || req.body?.cliente_id || null;
            if (singleClientId && !assignedClientIds.includes(String(singleClientId))) assignedClientIds.push(String(singleClientId));
            if (assignedClientIds.length > 0) {
                const { data: validUsers, error: validUsersErr } = await supabase.from('users').select('id, role').in('id', assignedClientIds);
                if (validUsersErr) throw validUsersErr;
                const validIds = new Set((validUsers || []).map(u => String(u.id)));
                const invalid = assignedClientIds.filter(id => !validIds.has(String(id)));
                if (invalid.length) {
                    return res.status(400).json({ success: false, error: 'IDs de cliente inválidos en asignación de compromiso', invalidClientIds: invalid });
                }
            }
        }

        const normalizedEntityId = entity_id ?? null;
        const updateData = {
            name,
            description,
            start_date,
            end_date,
            status,
            entity_id: normalizedEntityId,
            entity: normalizedEntityId,
            review_year,
            currency,
            project_type,
            review_type
        };
        
        // Agregar campos opcionales si existen
        if (budget_hours !== undefined && budget_hours !== null) {
            updateData.budget_hours = budget_hours;
            console.log('✅ Agregando budget_hours:', budget_hours);
        }
        if (budget_amount !== undefined && budget_amount !== null) {
            updateData.budget_amount = budget_amount;
            console.log('✅ Agregando budget_amount:', budget_amount);
        }
        // Actualizar preparador/revisor siempre que vengan en el body
        // (permite equipos con _id null y limpiar asignaciones previas)
        if (preparer_id !== undefined || preparer !== undefined) {
            updateData.preparer_id = preparer_id ?? null;
            updateData.preparer = preparer ?? null;
            console.log('✅ Agregando preparer:', updateData.preparer_id, updateData.preparer);
        }
        if (reviewer_id !== undefined || reviewer !== undefined) {
            updateData.reviewer_id = reviewer_id ?? null;
            updateData.reviewer = reviewer ?? null;
            console.log('✅ Agregando reviewer:', updateData.reviewer_id, updateData.reviewer);
        }
        if (team_id !== undefined) {
            updateData.team_id = team_id ?? null;
            console.log('Agregando team_id:', updateData.team_id);
        }
        if (hasClientAssignmentField) {
            updateData.clients = assignedClientIds || [];
            updateData.assigned_client_ids = assignedClientIds || [];
        }

        console.log('Datos finales a actualizar:', updateData);

        let { data, error } = await supabase
            .from('commitments')
            .update(updateData)
            .eq('id', id)
            .select();
        if (error && hasClientAssignmentField && /clients|assigned_client_ids/i.test(error.message || '')) {
            const fallback = { ...updateData };
            delete fallback.clients;
            delete fallback.assigned_client_ids;
            ({ data, error } = await supabase.from('commitments').update(fallback).eq('id', id).select());
        }

        if (error) throw error;
        res.json({ success: true, data: data[0] });
    } catch (error) {
        console.error('Error updating commitment:', error);
        res.status(500).json({ success: false, error: 'Failed to update commitment' });
    }
});

// Delete a commitment (ESCRITURA DESTRUCTIVA: SOLO ADMINISTRADORES)
// Delete a commitment (ESCRITURA DESTRUCTIVA: SOLO ADMINISTRADORES)
// Elimina en cascada todos los datos relacionados (datasets, subcarpetas,
// consultas, observaciones, form_responses, etc.) antes de borrar el
// compromiso, para no violar llaves foráneas (p.ej. conjuntos_datos_commitment_id_fkey).
app.delete('/api/commitments/:id', requireNonClientForCommitmentMutation, requireDestructive, async (req, res) => {
    const id = req.params.id;
    try {
        const warn = (label, error) =>
            console.warn(`⚠️ Cascada compromiso ${id} - ${label}:`, error?.message || error);

        // SELECT/DELETE tolerantes a errores: si la tabla o columna no existe,
        // se loguea y se continúa.
        const selectWhereEq = async (table, columns, column, value) => {
            try {
                const { data, error } = await supabase.from(table).select(columns).eq(column, value);
                if (error) { warn(`${table} where ${column}=${value} (select)`, error); return []; }
                return data || [];
            } catch (err) { warn(`${table} where ${column}=${value} (select)`, err); return []; }
        };
        const deleteWhereEq = async (table, column, value) => {
            try {
                const { error } = await supabase.from(table).delete().eq(column, value);
                if (error) warn(`${table} where ${column}=${value}`, error);
            } catch (err) { warn(`${table} where ${column}=${value}`, err); }
        };
        const deleteWhereIn = async (table, column, values) => {
            if (!values?.length) return;
            try {
                const { error } = await supabase.from(table).delete().in(column, values);
                if (error) warn(`${table} where ${column} IN (${values.length} valores)`, error);
            } catch (err) { warn(`${table} where ${column} IN (${values.length} valores)`, err); }
        };
        const deleteByCommitment = (table, column = 'commitment_id') => deleteWhereEq(table, column, id);

        // 1. Datasets del compromiso con toda su cascada
        const datasetRows = await selectWhereEq('conjuntos_datos', 'id', 'commitment_id', id);
        for (const ds of datasetRows) {
            const result = await deleteDatasetCascade(ds.id);
            if (!result.success) {
                console.error('Error eliminando dataset del compromiso:', ds.id, result.error);
                return res.status(500).json({
                    success: false,
                    error: `Error eliminando datos del dataset ${ds.id}: ${result.error.message}`
                });
            }
        }

        // 2. Tablas ligadas por commitment_id, hijas antes que padres
        const runIds = (await selectWhereEq('ledger_integrity_runs', 'id', 'commitment_id', id)).map(r => r.id);
        await deleteWhereIn('ledger_integrity_rows', 'run_id', runIds);
        await deleteByCommitment('ledger_integrity_rows');
        await deleteByCommitment('ledger_integrity_runs');

        const consultaIds = (await selectWhereEq('consultas', 'id', 'commitment_id', id)).map(r => r.id);
        await deleteWhereIn('consulta_envios', 'consulta_id', consultaIds);
        await deleteByCommitment('consultas');

        const subfolderIds = (await selectWhereEq('subcarpetas', 'id', 'commitment_id', id)).map(r => r.id);
        await deleteWhereIn('subdocumentos', 'parent_folder_id', subfolderIds);
        await deleteByCommitment('subdocumentos');
        await deleteWhereIn('subcarpetas', 'parent_folder_id', subfolderIds);
        await deleteByCommitment('subcarpetas');

        await deleteByCommitment('observaciones');
        await deleteByCommitment('account_assignments');
        await deleteByCommitment('cuentas_contables');
        await deleteByCommitment('form_responses');

        // 3. Finalmente el compromiso
        const { data, error } = await supabase
            .from('commitments')
            .delete()
            .eq('id', id)
            .select();

        if (error) {
            console.error('Supabase error deleting commitment:', error);
            return res.status(500).json({
                success: false,
                error: `No se pudo eliminar el compromiso: ${error.message}`,
                details: error.details || null
            });
        }

        if (!data || data.length === 0) {
            console.warn('Delete commitment: no rows affected', { id });
            return res.status(404).json({ success: false, error: 'No se encontró el compromiso a eliminar.' });
        }

        console.log(`✅ Compromiso ${id} eliminado en cascada: ${datasetRows.length} datasets`);
        res.json({
            success: true,
            data: { message: 'Commitment deleted', deletedDatasets: datasetRows.length }
        });
    } catch (error) {
        console.error('Error deleting commitment (unexpected):', error);
        res.status(500).json({ success: false, error: error.message || 'Failed to delete commitment', stack: error.stack });
    }
});

// ============================================
// WORK GROUPS API ENDPOINTS
// ============================================

// Get all work groups
app.get('/api/work-groups', requireRoles(['admin','administrador','programador','socio','auditor','auditor_senior','cliente'], 'GROUPS_ACCESS_DENIED', 'Acceso denegado a grupos.'), async (req, res) => {
    try {
        const { data, error } = await supabase
            .from('work_groups')
            .select('*')
            .order('created_at', { ascending: false });

        if (error) throw error;
        res.json({ success: true, data });
    } catch (error) {
        console.error('Error fetching work groups:', error);
        res.status(500).json({ success: false, error: 'Failed to fetch work groups' });
    }
});

// Get work group by ID
app.get('/api/work-groups/:id', requireRoles(['admin','administrador','programador','socio','auditor','auditor_senior','cliente'], 'GROUPS_ACCESS_DENIED', 'Acceso denegado a grupos.'), async (req, res) => {
    const id = req.params.id;
    try {
        const { data, error } = await supabase
            .from('work_groups')
            .select('*')
            .eq('id', id)
            .single();

        if (error && error.code !== 'PGRST116') throw error;

        if (!data) {
            res.status(404).json({ success: false, error: 'Work group not found' });
        } else {
            res.json({ success: true, data });
        }
    } catch (error) {
        console.error('Error fetching work group:', error);
        res.status(500).json({ success: false, error: 'Failed to fetch work group' });
    }
});

// Create a new work group (REQUIERE ROL DE EDITOR)
app.post('/api/work-groups', requireEditor, async (req, res) => {
    if (isClientRole(req?.user?.role)) return res.status(403).json({ success:false, error:'Acceso restringido: cliente no puede gestionar grupos.', code:'CLIENT_GROUP_FORBIDDEN' });
    const { name, description, members, commitments } = req.body;
    try {
        const { data, error } = await supabase
            .from('work_groups')
            .insert([{ name, description, members: members || [], commitments: commitments || [] }])
            .select();

        if (error) throw error;
        res.status(201).json({ success: true, data: data[0] });
    } catch (error) {
        console.error('Error creating work group:', error);
        res.status(500).json({ success: false, error: 'Failed to create work group' });
    }
});

// Update a work group (REQUIERE ROL DE EDITOR)
app.put('/api/work-groups/:id', requireEditor, async (req, res) => {
    if (isClientRole(req?.user?.role)) return res.status(403).json({ success:false, error:'Acceso restringido: cliente no puede gestionar grupos.', code:'CLIENT_GROUP_FORBIDDEN' });
    const id = req.params.id;
    const { name, description, members, commitments } = req.body;
    try {
        const { data, error } = await supabase
            .from('work_groups')
            .update({ name, description, members, commitments })
            .eq('id', id)
            .select();

        if (error) throw error;
        res.json({ success: true, data: data[0] });
    } catch (error) {
        console.error('Error updating work group:', error);
        res.status(500).json({ success: false, error: 'Failed to update work group' });
    }
});

// Delete a work group (ESCRITURA DESTRUCTIVA: SOLO ADMINISTRADORES)
app.delete('/api/work-groups/:id', requireDestructive, async (req, res) => {
    const id = req.params.id;
    try {
        const { data, error } = await supabase
            .from('work_groups')
            .delete()
            .eq('id', id);

        if (error) throw error;
        res.json({ success: true, data: { message: 'Work group deleted' } });
    } catch (error) {
        console.error('Error deleting work group:', error);
        res.status(500).json({ success: false, error: 'Failed to delete work group' });
    }
});

// ============================================
// RECORDS (LOGS) API ENDPOINTS
// ============================================

// Get all records with pagination
app.get('/api/records', requireRoles(['admin','administrador','programador','socio','auditor','auditor_senior','cliente'], 'RECORDS_ACCESS_DENIED', 'Acceso denegado a registros.'), async (req, res) => {
    try {
        const { limit = 100, offset = 0, username, action } = req.query;
        const requester = getRequester(req);
        const lim = Math.max(1, parseInt(limit, 10) || 100);
        const off = Math.max(0, parseInt(offset, 10) || 0);

        let query = supabase
            .from('records')
            .select('*', { count: 'exact' })
            .order('timestamp', { ascending: false })
            .range(off, off + lim - 1);

        if (username) {
            query = query.eq('username', username);
        }
        if (action) {
            query = query.eq('action', action);
        }

        const { data, error, count } = await query;
        if (error) throw error;

        let records = Array.isArray(data) ? data : [];
        // Roles internos ven todo; cliente solo ve registros relacionados consigo/asignados.
        if (isClientRole(requester.role)) {
            const checks = await Promise.all(records.map(async (r) => {
                const ownById = requester.id && String(r.user_id || r.userId || r.created_by || '') === String(requester.id);
                const ownByUsername = requester.username && r.username && String(r.username).toLowerCase() === String(requester.username).toLowerCase();
                const ownByEmail = requester.email && r.username && String(r.username).toLowerCase() === String(requester.email).toLowerCase();
                const ownByName = requester.name && r.username && String(r.username).toLowerCase() === String(requester.name).toLowerCase();
                const related = ownById || ownByUsername || ownByEmail || ownByName || await canClientAccessRecord(r, requester.id);
                return related ? r : null;
            }));
            records = checks.filter(Boolean);
        }
        records.sort((x, y) => new Date(y.timestamp || y.created_at || 0) - new Date(x.timestamp || x.created_at || 0));
        res.json({ success: true, data: { data: records, count: isClientRole(requester.role) ? records.length : count, limit: lim, offset: off } });
    } catch (error) {
        console.error('Error fetching records:', error);
        res.status(500).json({ success: false, error: 'Failed to fetch records' });
    }
});

// Get record by ID
app.get('/api/records/:id', requireRoles(['admin','administrador','programador','socio','auditor','auditor_senior','cliente'], 'RECORDS_ACCESS_DENIED', 'Acceso denegado a registros.'), async (req, res) => {
    const id = req.params.id;
    try {
        const requester = getRequester(req);
        const { data, error } = await supabase
            .from('records')
            .select('*')
            .eq('id', id)
            .single();

        if (error && error.code !== 'PGRST116') throw error;

        if (!data) {
            res.status(404).json({ success: false, error: 'Record not found' });
        } else {
            if (isClientRole(requester.role)) {
                const ownById = requester.id && String(data.user_id || data.userId || data.created_by || '') === String(requester.id);
                const ownByUsername = requester.username && data.username && String(data.username).toLowerCase() === String(requester.username).toLowerCase();
                const ownByEmail = requester.email && data.username && String(data.username).toLowerCase() === String(requester.email).toLowerCase();
                const ownByName = requester.name && data.username && String(data.username).toLowerCase() === String(requester.name).toLowerCase();
                const allowed = ownById || ownByUsername || ownByEmail || ownByName || await canClientAccessRecord(data, requester.id);
                if (!allowed) return res.status(403).json({ success:false, error:'Acceso denegado: registro no relacionado con el cliente.', code:'CLIENT_RECORD_FORBIDDEN' });
            }
            res.json({ success: true, data });
        }
    } catch (error) {
        console.error('Error fetching record:', error);
        res.status(500).json({ success: false, error: 'Failed to fetch record' });
    }
});

// Create a new record (log)
app.post('/api/records', requireRoles(['admin','administrador','programador','socio','auditor','auditor_senior','cliente'], 'RECORDS_ACCESS_DENIED', 'Acceso denegado a registros.'), async (req, res) => {
    const { username, action, entity, commitment, details } = req.body;
    try {
        const { data, error } = await supabase
            .from('records')
            .insert([{ username, action, entity, commitment, details }])
            .select();

        if (error) throw error;
        res.status(201).json({ success: true, data: data[0] });
    } catch (error) {
        console.error('Error creating record:', error);
        res.status(500).json({ success: false, error: 'Failed to create record' });
    }
});

// Delete a record
app.delete('/api/records/:id', requireDestructive, async (req, res) => {
    const id = req.params.id;
    try {
        const { data, error } = await supabase
            .from('records')
            .delete()
            .eq('id', id);

        if (error) throw error;
        res.json({ success: true, data: { message: 'Record deleted' } });
    } catch (error) {
        console.error('Error deleting record:', error);
        res.status(500).json({ success: false, error: 'Failed to delete record' });
    }
});

// Get records by date range
app.get('/api/records/range/:startDate/:endDate', requireRoles(['admin','administrador','programador','socio','auditor','auditor_senior','cliente'], 'RECORDS_ACCESS_DENIED', 'Acceso denegado a registros.'), async (req, res) => {
    const { startDate, endDate } = req.params;
    try {
        const { data, error } = await supabase
            .from('records')
            .select('*')
            .gte('timestamp', startDate)
            .lte('timestamp', endDate)
            .order('timestamp', { ascending: false });

        if (error) throw error;
        res.json({ success: true, data });
    } catch (error) {
        console.error('Error fetching records by date range:', error);
        res.status(500).json({ success: false, error: 'Failed to fetch records' });
    }
});

// ============================================
// AUDIT FORMS API ENDPOINTS
// ============================================

// Get audit form by type for current user
app.get('/api/audit/forms/:formType', requireAuditAccess, async (req, res) => {
    const { formType } = req.params;
    // TODO: Get user_id from authenticated session
    const user_id = req.user.id; // identidad verificada por authenticateToken

    if (!user_id) {
        return res.status(401).json({ error: 'Usuario no autenticado' });
    }

    try {
        const { data, error } = await supabase
            .from('audit_forms')
            .select('*')
            .eq('form_type', formType)
            .eq('user_id', user_id)
            .single();

        if (error && error.code !== 'PGRST116') throw error;

        if (!data) {
            res.status(404).json({ success: false, error: 'Formulario no encontrado' });
        } else {
            res.json({ success: true, data });
        }
    } catch (error) {
        console.error('Error fetching audit form:', error);
        res.status(500).json({ success: false, error: 'Failed to fetch audit form' });
    }
});

// Create/update audit form
// Endpoint de login deshabilitado: la autenticación se realiza únicamente via Supabase Auth desde el frontend
app.post('/api/auth/login', (_req, res) => {
    return res.status(410).json({
        success: false,
        error: 'Autenticación movida a Supabase Auth. Usa supabase.auth.signInWithPassword desde el frontend.'
    });
});

// ============================================
// AUDIT LOGS SERVICE ENDPOINTS
// ============================================

app.get('/api/audit/logs', requireRoles(['admin','administrador','programador','socio','auditor','auditor_senior'], 'AUDIT_LOGS_DENIED', 'Acceso denegado a logs de auditoría.'), async (req, res) => {
    try {
        const sinceParam = sanitizeString(req.query.since);
        const limitParam = parseIntWithDefault(req.query.limit, 200);

        if (limitParam <= 0 || limitParam > 1000) {
            return res.status(400).json({
                success: false,
                error: 'El parámetro "limit" debe estar entre 1 y 1000.'
            });
        }

        const query = supabase
            .from('audit_logs')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(limitParam);

        if (sinceParam) {
            const sinceDate = new Date(sinceParam);
            if (Number.isNaN(sinceDate.getTime())) {
                return res.status(400).json({
                    success: false,
                    error: 'El parámetro "since" no es una fecha válida ISO 8601.'
                });
            }
            query.gte('created_at', sinceDate.toISOString());
        } else {
            const threeHoursAgo = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
            query.gte('created_at', threeHoursAgo);
        }

        const { data, error } = await query;

        if (error) {
            console.error('❌ Error obteniendo audit logs:', error);
            return res.status(500).json({
                success: false,
                error: 'No se pudieron obtener los audit logs'
            });
        }

        return res.json({
            success: true,
            data: data || []
        });
    } catch (error) {
        console.error('❌ Excepción en /api/audit/logs:', error);
        return res.status(500).json({
            success: false,
            error: 'Error interno al obtener audit logs'
        });
    }
});

// ============================================
// AUDIT REVIEWS API ENDPOINTS
// ============================================

// Get reviews for a form
app.get('/api/audit/reviews/:formId', requireAuditAccess, async (req, res) => {
    const { formId } = req.params;

    try {
        const { data, error } = await supabase
            .from('audit_reviews')
            .select('*')
            .eq('form_id', formId)
            .order('created_at', { ascending: false });

        if (error) throw error;
        res.json({ success: true, data });
    } catch (error) {
        console.error('Error fetching audit reviews:', error);
        res.status(500).json({ success: false, error: 'Failed to fetch audit reviews' });
    }
});

// Update review status (admin only)
app.post('/api/audit/reviews', requireAuditAccess, async (req, res) => {
    const { formId, questionId, reviewed, reviewedBy } = req.body;

    if (!formId || !questionId || reviewed === undefined) {
        return res.status(400).json({ error: 'formId, questionId y reviewed son requeridos' });
    }

    // TODO: Check if user is admin
    // For now, assume reviewedBy is provided and valid

    try {
        // Check if review already exists
        const { data: existingReview } = await supabase
            .from('audit_reviews')
            .select('id')
            .eq('form_id', formId)
            .eq('question_id', questionId)
            .single();

        let result;
        if (existingReview) {
            // Update existing review
            const updateData = { reviewed };
            if (reviewed) {
                updateData.reviewed_by = reviewedBy;
                updateData.reviewed_at = new Date().toISOString();
            }

            const { data, error } = await supabase
                .from('audit_reviews')
                .update(updateData)
                .eq('id', existingReview.id)
                .select();

            if (error) throw error;
            result = data[0];
        } else {
            // Create new review
            const insertData = {
                form_id: formId,
                question_id: questionId,
                reviewed
            };
            if (reviewed) {
                insertData.reviewed_by = reviewedBy;
                insertData.reviewed_at = new Date().toISOString();
            }

            const { data, error } = await supabase
                .from('audit_reviews')
                .insert([insertData])
                .select();

            if (error) throw error;
            result = data[0];
        }

        res.status(existingReview ? 200 : 201).json({ success: true, data: result });
    } catch (error) {
        console.error('Error updating audit review:', error);
        res.status(500).json({ success: false, error: 'Failed to update audit review' });
    }
});

// ============================================

// ============================================
// CLIENTES API ENDPOINTS
// ============================================

// ============================================
// USUARIOS API ENDPOINTS
// ============================================

// Get all users
app.get('/api/usuarios', requireRoles(['admin','administrador','programador','socio','auditor','auditor_senior'], 'USERS_ACCESS_DENIED', 'Acceso denegado a usuarios.'), async (req, res) => {
    try {
        const { data, error } = await supabase
            .from('users')
            .select('*')
            .order('created_at', { ascending: false });

        if (error) throw error;
        res.json({ success: true, data });
    } catch (error) {
        console.error('Error fetching usuarios:', error);
        res.status(500).json({ success: false, error: 'Failed to fetch usuarios' });
    }
});

// Get user by ID
app.get('/api/usuarios/:id', requireRoles(['admin','administrador','programador','socio','auditor','auditor_senior'], 'USERS_ACCESS_DENIED', 'Acceso denegado a usuarios.'), async (req, res) => {
    try {
        const { id } = req.params;
        const { data, error } = await supabase
            .from('users')
            .select('*')
            .eq('id', id)
            .single();

        if (error && error.code !== 'PGRST116') throw error;

        if (!data) {
            res.status(404).json({ success: false, error: 'Usuario no encontrado' });
        } else {
            res.json({ success: true, data });
        }
    } catch (error) {
        console.error('Error fetching usuario:', error);
        res.status(500).json({ success: false, error: 'Failed to fetch usuario' });
    }
});

// Create user (SOLO ADMINISTRADORES)
app.post('/api/usuarios', requireAdmin, async (req, res) => {
    const body = req.body || {};
    const fullName = body.full_name || body.name || body.nombre;
    const email = body.email || body.correo;
    const password = body.password;
    const role = (body.role || body.rol || '').toLowerCase();
    const username = body.username || (email ? email.split('@')[0] : null);
    const phone = body.phone || body.telefono;
    const groups = body.groups || body.grupos || (body.team ? [body.team] : []);
    const team = body.team || null;

    if (!username || !password || !fullName || !email || !role) {
        return res.status(400).json({ success: false, error: 'username, password, full_name, email y role son requeridos' });
    }

    try {
        // 1) Crear usuario en Supabase Auth usando service role
        const { data: authData, error: authError } = await supabase.auth.admin.createUser({
            email,
            password,
            email_confirm: true,
            user_metadata: {
                full_name: fullName,
                role,
                team,
                groups
            }
        });

        if (authError || !authData?.user?.id) {
            console.error('Error creando usuario en Supabase Auth:', authError);
            return res.status(500).json({ success: false, error: authError?.message || 'No se pudo crear usuario en Auth' });
        }

        const authUserId = authData.user.id;

        // 2) Upsert en tabla public.users con el mismo ID para respetar la FK
        const userRecord = {
            id: authUserId,
            username,
            full_name: fullName,
            email,
            phone,
            role,
            is_active: true,
            groups,
            raw_user_meta_data: {
                full_name: fullName,
                role,
                team,
                groups
            }
        };

        const { data, error } = await supabase
            .from('users')
            .upsert([userRecord])
            .select()
            .limit(1);

        if (error) throw error;
        res.status(201).json({ success: true, data: data[0] });
    } catch (error) {
        console.error('Error creating usuario:', error);
        res.status(500).json({ success: false, error: error?.message || 'Failed to create usuario' });
    }
});

// Update user (SOLO ADMINISTRADORES)
app.put('/api/usuarios/:id', requireAdmin, async (req, res) => {
    const { id } = req.params;
    const body = req.body || {};
    
    // Construir payload dinámicamente solo con los campos proporcionados
    const payload = {};
    
    if (body.username !== undefined) payload.username = body.username;
    if (body.full_name !== undefined) payload.full_name = body.full_name;
    if (body.name !== undefined) payload.full_name = body.name;
    if (body.nombre !== undefined) payload.full_name = body.nombre;
    if (body.email !== undefined) payload.email = body.email;
    if (body.correo !== undefined) payload.email = body.correo;
    if (body.phone !== undefined) payload.phone = body.phone;
    if (body.telefono !== undefined) payload.phone = body.telefono;
    if (body.role !== undefined) payload.role = body.role;
    if (body.rol !== undefined) payload.role = body.rol;
    if (body.raw_user_meta_data !== undefined) payload.raw_user_meta_data = body.raw_user_meta_data;

    console.log(`🔄 Actualizando usuario ${id} con payload:`, payload);

    try {
        const { data, error } = await supabase
            .from('users')
            .update(payload)
            .eq('id', id)
            .select();

        if (error) {
            console.error('❌ Error en Supabase al actualizar usuario:', error);
            throw error;
        }
        
        if (!data || !data.length) {
            return res.status(404).json({ success: false, error: 'Usuario no encontrado' });
        }

        console.log(`✅ Usuario ${id} actualizado correctamente:`, data[0]);
        res.json({ success: true, data: data[0] });
    } catch (error) {
        console.error('Error updating usuario:', error);
        res.status(500).json({ success: false, error: 'Failed to update usuario' });
    }
});

// Delete user (SOLO ADMINISTRADORES)
app.delete('/api/usuarios/:id', requireAdmin, async (req, res) => {
    const { id } = req.params;
    try {
        const { error } = await supabase
            .from('users')
            .delete()
            .eq('id', id);

        if (error) throw error;
        res.json({ success: true, data: { message: 'Usuario eliminado' } });
    } catch (error) {
        console.error('Error deleting usuario:', error);
        res.status(500).json({ success: false, error: 'Failed to delete usuario' });
    }
});


// Get all clientes
app.get('/api/clientes', requireRoles(['admin','administrador','programador','socio','auditor','auditor_senior'], 'CLIENTES_ACCESS_DENIED', 'Acceso denegado a clientes.'), async (req, res) => {
    try {
        const { data, error } = await supabase
            .from('clientes')
            .select(`
                *,
                usuarios (
                    id,
                    nombre,
                    correo
                )
            `)
            .order('creado_en', { ascending: false });

        if (error) throw error;
        res.json({ success: true, data });
    } catch (error) {
        console.error('Error fetching clientes:', error);
        res.status(500).json({ success: false, error: 'Failed to fetch clientes' });
    }
});

// Get cliente by ID
app.get('/api/clientes/:id', requireRoles(['admin','administrador','programador','socio','auditor','auditor_senior'], 'CLIENTES_ACCESS_DENIED', 'Acceso denegado a clientes.'), async (req, res) => {
    const id = req.params.id;
    try {
        const { data, error } = await supabase
            .from('clientes')
            .select(`
                *,
                usuarios (
                    id,
                    nombre,
                    correo
                )
            `)
            .eq('id', id)
            .single();

        if (error && error.code !== 'PGRST116') throw error;

        if (!data) {
            res.status(404).json({ success: false, error: 'Cliente not found' });
        } else {
            res.json({ success: true, data });
        }
    } catch (error) {
        console.error('Error fetching cliente:', error);
        res.status(500).json({ success: false, error: 'Failed to fetch cliente' });
    }
});

// Create a new cliente (REQUIERE ROL DE EDITOR)
app.post('/api/clientes', requireEditor, async (req, res) => {
    if (isClientRole(req?.user?.role)) return res.status(403).json({success:false,error:'Acceso restringido para cliente.',code:'CLIENT_FORBIDDEN'});
    const { nombre_empresa, nit, direccion, telefono, user_id } = req.body;
    try {
        const { data, error } = await supabase
            .from('clientes')
            .insert([{ nombre_empresa, nit, direccion, telefono, user_id }])
            .select();

        if (error) throw error;
        res.status(201).json({ success: true, data: data[0] });
    } catch (error) {
        console.error('Error creating cliente:', error);
        res.status(500).json({ success: false, error: 'Failed to create cliente' });
    }
});

// Update a cliente (REQUIERE ROL DE EDITOR)
app.put('/api/clientes/:id', requireEditor, async (req, res) => {
    if (isClientRole(req?.user?.role)) return res.status(403).json({success:false,error:'Acceso restringido para cliente.',code:'CLIENT_FORBIDDEN'});
    const id = req.params.id;
    const { nombre_empresa, nit, direccion, telefono, user_id } = req.body;
    try {
        const { data, error } = await supabase
            .from('clientes')
            .update({ nombre_empresa, nit, direccion, telefono, user_id })
            .eq('id', id)
            .select();

        if (error) throw error;
        res.json({ success: true, data: data[0] });
    } catch (error) {
        console.error('Error updating cliente:', error);
        res.status(500).json({ success: false, error: 'Failed to update cliente' });
    }
});

// Delete a cliente (ESCRITURA DESTRUCTIVA: SOLO ADMINISTRADORES)
app.delete('/api/clientes/:id', requireDestructive, async (req, res) => {
    const id = req.params.id;
    try {
        const { data, error } = await supabase
            .from('clientes')
            .delete()
            .eq('id', id);

        if (error) throw error;
        res.json({ success: true, data: { message: 'Cliente deleted' } });
    } catch (error) {
        console.error('Error deleting cliente:', error);
        res.status(500).json({ success: false, error: 'Failed to delete cliente' });
    }
});

// ============================================
// AUDITORIAS API ENDPOINTS
// ============================================

// Get all auditorias
app.get('/api/auditorias', requireAuditAccess, async (req, res) => {
    try {
        const { data, error } = await supabase
            .from('auditorias')
            .select(`
                *,
                clientes (
                    id,
                    nombre_empresa,
                    nit
                ),
                usuarios:auditor_id (
                    id,
                    nombre,
                    correo
                ),
                usuarios:creado_por (
                    id,
                    nombre,
                    correo
                )
            `)
            .order('creado_en', { ascending: false });

        if (error) throw error;
        res.json({ success: true, data });
    } catch (error) {
        console.error('Error fetching auditorias:', error);
        res.status(500).json({ success: false, error: 'Failed to fetch auditorias' });
    }
});

// Get auditoria by ID
app.get('/api/auditorias/:id', requireAuditAccess, async (req, res) => {
    const id = req.params.id;
    try {
        const { data, error } = await supabase
            .from('auditorias')
            .select(`
                *,
                clientes (
                    id,
                    nombre_empresa,
                    nit
                ),
                usuarios:auditor_id (
                    id,
                    nombre,
                    correo
                ),
                usuarios:creado_por (
                    id,
                    nombre,
                    correo
                )
            `)
            .eq('id', id)
            .single();

        if (error && error.code !== 'PGRST116') throw error;

        if (!data) {
            res.status(404).json({ success: false, error: 'Auditoria not found' });
        } else {
            res.json({ success: true, data });
        }
    } catch (error) {
        console.error('Error fetching auditoria:', error);
        res.status(500).json({ success: false, error: 'Failed to fetch auditoria' });
    }
});

// Get auditorias by cliente
app.get('/api/auditorias/cliente/:clienteId', requireAuditAccess, async (req, res) => {
    const clienteId = req.params.clienteId;
    try {
        const { data, error } = await supabase
            .from('auditorias')
            .select(`
                *,
                usuarios:auditor_id (
                    id,
                    nombre,
                    correo
                )
            `)
            .eq('cliente_id', clienteId)
            .order('creado_en', { ascending: false });

        if (error) throw error;
        res.json({ success: true, data });
    } catch (error) {
        console.error('Error fetching auditorias by cliente:', error);
        res.status(500).json({ success: false, error: 'Failed to fetch auditorias' });
    }
});

// Create a new auditoria (REQUIERE ROL DE EDITOR)
app.post('/api/auditorias', requireAuditAccess, async (req, res) => {
    const { cliente_id, auditor_id, creado_por, tipo, fecha_inicio, fecha_fin, estado, comentarios } = req.body;
    try {
        const { data, error } = await supabase
            .from('auditorias')
            .insert([{ cliente_id, auditor_id, creado_por, tipo, fecha_inicio, fecha_fin, estado: estado || 'planificada', comentarios }])
            .select();

        if (error) throw error;
        res.status(201).json({ success: true, data: data[0] });
    } catch (error) {
        console.error('Error creating auditoria:', error);
        res.status(500).json({ success: false, error: 'Failed to create auditoria' });
    }
});

// Update an auditoria (REQUIERE ROL DE EDITOR)
app.put('/api/auditorias/:id', requireAuditAccess, async (req, res) => {
    const id = req.params.id;
    const { cliente_id, auditor_id, tipo, fecha_inicio, fecha_fin, estado, comentarios } = req.body;
    try {
        const { data, error } = await supabase
            .from('auditorias')
            .update({ cliente_id, auditor_id, tipo, fecha_inicio, fecha_fin, estado, comentarios })
            .eq('id', id)
            .select();

        if (error) throw error;
        res.json({ success: true, data: data[0] });
    } catch (error) {
        console.error('Error updating auditoria:', error);
        res.status(500).json({ success: false, error: 'Failed to update auditoria' });
    }
});

// Delete an auditoria (ESCRITURA DESTRUCTIVA: SOLO ADMINISTRADORES)
app.delete('/api/auditorias/:id', requireDestructive, async (req, res) => {
    const id = req.params.id;
    try {
        const { data, error } = await supabase
            .from('auditorias')
            .delete()
            .eq('id', id);

        if (error) throw error;
        res.json({ success: true, data: { message: 'Auditoria deleted' } });
    } catch (error) {
        console.error('Error deleting auditoria:', error);
        res.status(500).json({ success: false, error: 'Failed to delete auditoria' });
    }
});

// ============================================
// HALLAZGOS API ENDPOINTS
// ============================================

// Get all hallazgos
app.get('/api/hallazgos', requireAuditAccess, async (req, res) => {
    try {
        const { data, error } = await supabase
            .from('hallazgos')
            .select(`
                *,
                auditorias (
                    id,
                    tipo,
                    estado,
                    clientes (
                        id,
                        nombre_empresa
                    )
                ),
                usuarios:registrado_por (
                    id,
                    nombre,
                    correo
                )
            `)
            .order('fecha_registro', { ascending: false });

        if (error) throw error;
        res.json({ success: true, data });
    } catch (error) {
        console.error('Error fetching hallazgos:', error);
        res.status(500).json({ success: false, error: 'Failed to fetch hallazgos' });
    }
});

// Get hallazgo by ID
app.get('/api/hallazgos/:id', requireAuditAccess, async (req, res) => {
    const id = req.params.id;
    try {
        const { data, error } = await supabase
            .from('hallazgos')
            .select(`
                *,
                auditorias (
                    id,
                    tipo,
                    estado,
                    clientes (
                        id,
                        nombre_empresa
                    )
                ),
                usuarios:registrado_por (
                    id,
                    nombre,
                    correo
                )
            `)
            .eq('id', id)
            .single();

        if (error && error.code !== 'PGRST116') throw error;

        if (!data) {
            res.status(404).json({ success: false, error: 'Hallazgo not found' });
        } else {
            res.json({ success: true, data });
        }
    } catch (error) {
        console.error('Error fetching hallazgo:', error);
        res.status(500).json({ success: false, error: 'Failed to fetch hallazgo' });
    }
});

// Get hallazgos by auditoria
app.get('/api/hallazgos/auditoria/:auditoriaId', requireAuditAccess, async (req, res) => {
    const auditoriaId = req.params.auditoriaId;
    try {
        const { data, error } = await supabase
            .from('hallazgos')
            .select(`
                *,
                usuarios:registrado_por (
                    id,
                    nombre,
                    correo
                )
            `)
            .eq('auditoria_id', auditoriaId)
            .order('fecha_registro', { ascending: false });

        if (error) throw error;
        res.json({ success: true, data });
    } catch (error) {
        console.error('Error fetching hallazgos by auditoria:', error);
        res.status(500).json({ success: false, error: 'Failed to fetch hallazgos' });
    }
});

// Create a new hallazgo (REQUIERE ROL DE EDITOR)
app.post('/api/hallazgos', requireAuditAccess, async (req, res) => {
    const { auditoria_id, registrado_por, descripcion, severidad, impacto, recomendacion } = req.body;
    try {
        const { data, error } = await supabase
            .from('hallazgos')
            .insert([{ auditoria_id, registrado_por, descripcion, severidad, impacto, recomendacion }])
            .select();

        if (error) throw error;
        res.status(201).json({ success: true, data: data[0] });
    } catch (error) {
        console.error('Error creating hallazgo:', error);
        res.status(500).json({ success: false, error: 'Failed to create hallazgo' });
    }
});

// Update a hallazgo (REQUIERE ROL DE EDITOR)
app.put('/api/hallazgos/:id', requireAuditAccess, async (req, res) => {
    const id = req.params.id;
    const { auditoria_id, registrado_por, descripcion, severidad, impacto, recomendacion } = req.body;
    try {
        const { data, error } = await supabase
            .from('hallazgos')
            .update({ auditoria_id, registrado_por, descripcion, severidad, impacto, recomendacion })
            .eq('id', id)
            .select();

        if (error) throw error;
        res.json({ success: true, data: data[0] });
    } catch (error) {
        console.error('Error updating hallazgo:', error);
        res.status(500).json({ success: false, error: 'Failed to update hallazgo' });
    }
});

// Delete a hallazgo (ESCRITURA DESTRUCTIVA: SOLO ADMINISTRADORES)
app.delete('/api/hallazgos/:id', requireDestructive, async (req, res) => {
    const id = req.params.id;
    try {
        const { data, error } = await supabase
            .from('hallazgos')
            .delete()
            .eq('id', id);

        if (error) throw error;
        res.json({ success: true, data: { message: 'Hallazgo deleted' } });
    } catch (error) {
        console.error('Error deleting hallazgo:', error);
        res.status(500).json({ success: false, error: 'Failed to delete hallazgo' });
    }
});

// ============================================
// ACCIONES CORRECTIVAS API ENDPOINTS
// ============================================

// Get all acciones_correctivas
app.get('/api/acciones-correctivas', requireAuditAccess, async (req, res) => {
    try {
        const { data, error } = await supabase
            .from('acciones_correctivas')
            .select(`
                *,
                hallazgos (
                    id,
                    descripcion,
                    severidad,
                    auditorias (
                        id,
                        tipo,
                        clientes (
                            id,
                            nombre_empresa
                        )
                    )
                )
            `)
            .order('fecha_creacion', { ascending: false });

        if (error) throw error;
        res.json({ success: true, data });
    } catch (error) {
        console.error('Error fetching acciones correctivas:', error);
        res.status(500).json({ success: false, error: 'Failed to fetch acciones correctivas' });
    }
});

// Get accion correctiva by ID
app.get('/api/acciones-correctivas/:id', requireAuditAccess, async (req, res) => {
    const id = req.params.id;
    try {
        const { data, error } = await supabase
            .from('acciones_correctivas')
            .select(`
                *,
                hallazgos (
                    id,
                    descripcion,
                    severidad,
                    auditorias (
                        id,
                        tipo,
                        clientes (
                            id,
                            nombre_empresa
                        )
                    )
                )
            `)
            .eq('id', id)
            .single();

        if (error && error.code !== 'PGRST116') throw error;

        if (!data) {
            res.status(404).json({ success: false, error: 'Accion correctiva not found' });
        } else {
            res.json({ success: true, data });
        }
    } catch (error) {
        console.error('Error fetching accion correctiva:', error);
        res.status(500).json({ success: false, error: 'Failed to fetch accion correctiva' });
    }
});

// Get acciones correctivas by hallazgo
app.get('/api/acciones-correctivas/hallazgo/:hallazgoId', requireAuditAccess, async (req, res) => {
    const hallazgoId = req.params.hallazgoId;
    try {
        const { data, error } = await supabase
            .from('acciones_correctivas')
            .select('*')
            .eq('hallazgo_id', hallazgoId)
            .order('fecha_creacion', { ascending: false });

        if (error) throw error;
        res.json({ success: true, data });
    } catch (error) {
        console.error('Error fetching acciones correctivas by hallazgo:', error);
        res.status(500).json({ success: false, error: 'Failed to fetch acciones correctivas' });
    }
});

// Create a new accion correctiva (REQUIERE ROL DE EDITOR)
app.post('/api/acciones-correctivas', requireAuditAccess, async (req, res) => {
    const { hallazgo_id, descripcion, responsable, fecha_limite, estado, evidencia_url } = req.body;
    try {
        const { data, error } = await supabase
            .from('acciones_correctivas')
            .insert([{ hallazgo_id, descripcion, responsable, fecha_limite, estado: estado || 'pendiente', evidencia_url }])
            .select();

        if (error) throw error;
        res.status(201).json({ success: true, data: data[0] });
    } catch (error) {
        console.error('Error creating accion correctiva:', error);
        res.status(500).json({ success: false, error: 'Failed to create accion correctiva' });
    }
});

// Update an accion correctiva (REQUIERE ROL DE EDITOR)
app.put('/api/acciones-correctivas/:id', requireAuditAccess, async (req, res) => {
    const id = req.params.id;
    const { hallazgo_id, descripcion, responsable, fecha_limite, estado, evidencia_url } = req.body;
    try {
        const { data, error } = await supabase
            .from('acciones_correctivas')
            .update({ hallazgo_id, descripcion, responsable, fecha_limite, estado, evidencia_url })
            .eq('id', id)
            .select();

        if (error) throw error;
        res.json({ success: true, data: data[0] });
    } catch (error) {
        console.error('Error updating accion correctiva:', error);
        res.status(500).json({ success: false, error: 'Failed to update accion correctiva' });
    }
});

// Delete an accion correctiva (ESCRITURA DESTRUCTIVA: SOLO ADMINISTRADORES)
app.delete('/api/acciones-correctivas/:id', requireDestructive, async (req, res) => {
    const id = req.params.id;
    try {
        const { data, error } = await supabase
            .from('acciones_correctivas')
            .delete()
            .eq('id', id);

        if (error) throw error;
        res.json({ success: true, data: { message: 'Accion correctiva deleted' } });
    } catch (error) {
        console.error('Error deleting accion correctiva:', error);
        res.status(500).json({ success: false, error: 'Failed to delete accion correctiva' });
    }
});

// ============================================
// BITACORA API ENDPOINTS
// ============================================

// Get all bitacora entries
app.get('/api/bitacora', async (req, res) => {
    try {
        const { limit = 100, offset = 0, usuario_id, accion, entidad } = req.query;

        let query = supabase
            .from('bitacora')
            .select(`
                *,
                usuarios (
                    id,
                    nombre,
                    correo
                )
            `, { count: 'exact' })
            .order('fecha', { ascending: false })
            .range(offset, offset + limit - 1);

        if (usuario_id) {
            query = query.eq('usuario_id', usuario_id);
        }
        if (accion) {
            query = query.eq('accion', accion);
        }
        if (entidad) {
            query = query.eq('entidad', entidad);
        }

        const { data, error, count } = await query;

        if (error) throw error;
        res.json({ success: true, data: { data, count, limit, offset } });
    } catch (error) {
        console.error('Error fetching bitacora:', error);
        res.status(500).json({ success: false, error: 'Failed to fetch bitacora' });
    }
});

// Get bitacora entry by ID
app.get('/api/bitacora/:id', async (req, res) => {
    const id = req.params.id;
    try {
        const { data, error } = await supabase
            .from('bitacora')
            .select(`
                *,
                usuarios (
                    id,
                    nombre,
                    correo
                )
            `)
            .eq('id', id)
            .single();

        if (error && error.code !== 'PGRST116') throw error;

        if (!data) {
            res.status(404).json({ success: false, error: 'Bitacora entry not found' });
        } else {
            res.json({ success: true, data });
        }
    } catch (error) {
        console.error('Error fetching bitacora entry:', error);
        res.status(500).json({ success: false, error: 'Failed to fetch bitacora entry' });
    }
});

// Get bitacora by date range
app.get('/api/bitacora/range/:startDate/:endDate', async (req, res) => {
    const { startDate, endDate } = req.params;
    try {
        const { data, error } = await supabase
            .from('bitacora')
            .select(`
                *,
                usuarios (
                    id,
                    nombre,
                    correo
                )
            `)
            .gte('fecha', startDate)
            .lte('fecha', endDate)
            .order('fecha', { ascending: false });

        if (error) throw error;
        res.json({ success: true, data });
    } catch (error) {
        console.error('Error fetching bitacora by date range:', error);
        res.status(500).json({ success: false, error: 'Failed to fetch bitacora' });
    }
});

// Create a new bitacora entry
app.post('/api/bitacora', async (req, res) => {
    const { usuario_id, accion, entidad, registro_id } = req.body;
    try {
        const { data, error } = await supabase
            .from('bitacora')
            .insert([{ usuario_id, accion, entidad, registro_id }])
            .select();

        if (error) throw error;
        res.status(201).json({ success: true, data: data[0] });
    } catch (error) {
        console.error('Error creating bitacora entry:', error);
        res.status(500).json({ success: false, error: 'Failed to create bitacora entry' });
    }
});

// Delete a bitacora entry
app.delete('/api/bitacora/:id', requireDestructive, async (req, res) => {
    const id = req.params.id;
    try {
        const { data, error } = await supabase
            .from('bitacora')
            .delete()
            .eq('id', id);

        if (error) throw error;
        res.json({ success: true, data: { message: 'Bitacora entry deleted' } });
    } catch (error) {
        console.error('Error deleting bitacora entry:', error);
        res.status(500).json({ success: false, error: 'Failed to delete bitacora entry' });
    }
});

// ============================================
// AUTHENTICATION ENDPOINTS
// ============================================

// Login endpoint
app.post('/api/auth/login', async (req, res) => {
    const { username, password } = req.body;

    try {
        const { data, error } = await supabase
            .from('users')
            .select('*')
            .eq('username', username)
            .eq('password', password)
            .single();

        if (error && error.code !== 'PGRST116') throw error;

        if (!data) {
            return res.status(401).json({ error: 'Invalid credentials' });
        }

        // Log the login action
        await supabase
            .from('records')
            .insert([{
                username: username,
                action: 'login',
                entity: null,
                commitment: null,
                details: { ip: req.ip, userAgent: req.get('user-agent') }
            }]);

        // Return user data without password
        const { password: _, ...userWithoutPassword } = data;
        res.json({ user: userWithoutPassword, message: 'Login successful' });

    } catch (error) {
        console.error('Error during login:', error);
        res.status(500).json({ error: 'Failed to login' });
    }
});

// Logout endpoint
app.post('/api/auth/logout', async (req, res) => {
    const { username } = req.body;

    try {
        // Log the logout action
        await supabase
            .from('records')
            .insert([{
                username: username,
                action: 'logout',
                entity: null,
                commitment: null,
                details: { ip: req.ip, userAgent: req.get('user-agent') }
            }]);

        res.json({ message: 'Logout successful' });

    } catch (error) {
        console.error('Error during logout:', error);
        res.status(500).json({ error: 'Failed to logout' });
    }
});

// Endpoint para procesar archivos y hacer consultas IA
app.post('/api/ai/process-files', requireRoles(['admin','administrador','programador','socio','auditor','auditor_senior'], 'AI_ACCESS_DENIED', 'Acceso restringido al asistente IA.'), upload.array('files', 5), async (req, res) => {
    try {
        const { prompt, context = 'soporte' } = req.body;
        const files = req.files || [];

        if (!prompt) {
            return res.status(400).json({ error: 'Prompt es requerido' });
        }

        let fullPrompt = prompt;

        // Procesar archivos adjuntos
        if (files.length > 0) {
            fullPrompt += '\n\nArchivos adjuntos:\n';

            for (const file of files) {
                try {
                    let fileContent = '';

                    if (file.mimetype.includes('spreadsheet') || file.originalname.endsWith('.xlsx') || file.originalname.endsWith('.xls')) {
                        fileContent = processExcelFile(file.buffer, file.originalname);
                    } else if (file.mimetype.includes('word') || file.originalname.endsWith('.docx') || file.originalname.endsWith('.doc')) {
                        fileContent = processWordFile(file.buffer, file.originalname);
                    } else if (file.mimetype === 'application/pdf') {
                        fileContent = processPDFFile(file.buffer, file.originalname);
                    } else if (file.mimetype.startsWith('image/')) {
                        fileContent = processImageFile(file.buffer, file.originalname);
                    } else if (file.mimetype === 'text/plain') {
                        fileContent = `Archivo de texto: ${file.originalname}\nContenido:\n${file.buffer.toString('utf-8')}`;
                    } else {
                        fileContent = `[Archivo: ${file.originalname}, tipo: ${file.mimetype}, tamaño: ${(file.size / 1024 / 1024).toFixed(2)} MB]`;
                    }

                    fullPrompt += `\n--- ${file.originalname} ---\n${fileContent}\n`;

                } catch (error) {
                    console.error(`Error procesando archivo ${file.originalname}:`, error);
                    fullPrompt += `\n--- ${file.originalname} ---\n[Error procesando archivo]\n`;
                }
            }
        }

        // Llamar a IA con el prompt completo
        const response = await callOpenAI(fullPrompt, AI_CONTEXTS[context] || AI_CONTEXTS.soporte, 1500, 0.7);

        // Log de la interacción
        console.log(`[${new Date().toISOString()}] IA file processing - Context: ${context}, Files: ${files.length}, Prompt length: ${fullPrompt.length}, Response length: ${response.length}`);

        res.json({ response, filesProcessed: files.length });

    } catch (error) {
        console.error('Error en /api/ai/process-files:', error);
        res.status(500).json({
            error: 'Error interno del servidor',
            message: 'Lo siento, hubo un error al procesar tu consulta con la IA. Por favor, intenta de nuevo más tarde.'
        });
    }
});

// Endpoint proxy para llamadas a IA
app.post('/api/ai/call', requireRoles(['admin','administrador','programador','socio','auditor','auditor_senior'], 'AI_ACCESS_DENIED', 'Acceso restringido al asistente IA.'), async (req, res) => {
    try {
        const { prompt, context = 'soporte', provider = 'openai', options = {} } = req.body;

        if (!prompt) {
            return res.status(400).json({ error: 'Prompt es requerido' });
        }

        const systemPrompt = AI_CONTEXTS[context] || AI_CONTEXTS.soporte;
        const maxTokens = options.maxTokens || 1000;
        const temperature = options.temperature || 0.7;

        let response;

        switch (provider) {
            case 'openai':
                response = await callOpenAI(prompt, systemPrompt, maxTokens, temperature);
                break;
            default:
                return res.status(400).json({ error: `Proveedor ${provider} no soportado` });
        }

        // Log de la interacción (puedes implementar logging más avanzado aquí)
        console.log(`[${new Date().toISOString()}] IA call - Context: ${context}, Prompt length: ${prompt.length}, Response length: ${response.length}`);

        res.json({ response });

    } catch (error) {
        console.error('Error en /api/ai/call:', error);
        res.status(500).json({
            error: 'Error interno del servidor',
            message: 'Lo siento, hubo un error al procesar tu consulta con la IA. Por favor, intenta de nuevo más tarde.'
        });
    }
});

// Función para llamar a OpenAI
async function callOpenAI(prompt, systemPrompt, maxTokens, temperature) {
    const response = await fetch(`${AI_CONFIG.openai.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${AI_CONFIG.openai.apiKey}`
        },
        body: JSON.stringify({
            model: AI_CONFIG.openai.models.chat,
            messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: prompt }
            ],
            max_tokens: maxTokens,
            temperature: temperature
        })
    });

    if (!response.ok) {
        const errorData = await response.text();
        throw new Error(`Error de OpenAI: ${response.status} ${response.statusText} - ${errorData}`);
    }

    const data = await response.json();
    return data.choices[0].message.content.trim();
}

// Endpoint para análisis de logs
app.post('/api/ai/analyze-logs', requireRoles(['admin','administrador','programador','socio','auditor','auditor_senior'], 'AI_ACCESS_DENIED', 'Acceso restringido al asistente IA.'), async (req, res) => {
    try {
        const { logs, analysisType = 'general' } = req.body;

        if (!logs || !Array.isArray(logs)) {
            return res.status(400).json({ error: 'Logs son requeridos y deben ser un array' });
        }

        const logsText = logs.map(log =>
            `[${log.timestamp}] ${log.username}: ${log.action} - ${log.entity || 'N/A'} - ${log.commitment || 'N/A'}`
        ).join('\n');

        let prompt;
        switch (analysisType) {
            case 'anomalies':
                prompt = `Analiza estos logs de CFE INSIGHT y identifica anomalías o patrones inusuales:\n\n${logsText}\n\nProporciona un resumen de hallazgos y recomendaciones.`;
                break;
            case 'patterns':
                prompt = `Analiza estos logs de CFE INSIGHT e identifica patrones de comportamiento:\n\n${logsText}\n\nDescribe los patrones encontrados y su significado.`;
                break;
            case 'recommendations':
                prompt = `Basado en estos logs de CFE INSIGHT, proporciona recomendaciones de auditoría:\n\n${logsText}\n\nSugiere mejoras en procesos y controles.`;
                break;
            default:
                prompt = `Analiza estos logs de CFE INSIGHT:\n\n${logsText}\n\nProporciona un resumen ejecutivo de las actividades registradas.`;
        }

        const response = await callOpenAI(prompt, AI_CONTEXTS.auditoria, 1500, 0.7);
        res.json({ response });

    } catch (error) {
        console.error('Error en /api/ai/analyze-logs:', error);
        res.status(500).json({ error: 'Error al analizar logs' });
    }
});

// Endpoint para generar reportes
app.post('/api/ai/generate-report', requireRoles(['admin','administrador','programador','socio','auditor','auditor_senior'], 'AI_ACCESS_DENIED', 'Acceso restringido a reportes IA.'), async (req, res) => {
    try {
        const { data, reportType = 'general' } = req.body;

        let prompt;
        switch (reportType) {
            case 'auditoria':
                prompt = `Genera un reporte de auditoría basado en los siguientes datos de CFE INSIGHT:\n\n${JSON.stringify(data, null, 2)}\n\nEstructura el reporte con: 1) Resumen Ejecutivo, 2) Hallazgos, 3) Recomendaciones, 4) Conclusiones.`;
                break;
            case 'compromisos':
                prompt = `Genera un reporte de seguimiento de compromisos basado en:\n\n${JSON.stringify(data, null, 2)}\n\nIncluye estado actual, riesgos identificados y próximos pasos.`;
                break;
            case 'usuarios':
                prompt = `Genera un reporte de actividad de usuarios basado en:\n\n${JSON.stringify(data, null, 2)}\n\nAnaliza patrones de uso y recomendaciones de capacitación.`;
                break;
            default:
                prompt = `Genera un reporte ejecutivo basado en los siguientes datos:\n\n${JSON.stringify(data, null, 2)}\n\nResume los puntos clave y tendencias.`;
        }

        const response = await callOpenAI(prompt, AI_CONTEXTS.reporte, 2000, 0.7);
        res.json({ response });

    } catch (error) {
        console.error('Error en /api/ai/generate-report:', error);
        res.status(500).json({ error: 'Error al generar reporte' });
    }
});

// Nuevo endpoint para obtener el último conjunto de datos de Excel
app.get('/api/excel/latest', async (req, res) => {
    try {
        const userId = getAuthenticatedUserId(req);
        const { entity_id, commitment_id } = req.query;
        // ?summary=1 devuelve solo los metadatos del dataset (sin las hojas del Excel).
        // Lo usan las secciones que solo necesitan el id; sin el parámetro la respuesta no cambia.
        const summaryOnly = req.query.summary === '1' || req.query.summary === 'true';

        console.log('🔍🔍🔍 DIAGNÓSTICO /api/excel/latest:');
        console.log('  userId:', userId);
        console.log('  entity_id:', entity_id);
        console.log('  commitment_id:', commitment_id);
        console.log('  req.headers:', Object.keys(req.headers));
        
        if (!userId) {
            console.error('❌ ERROR: userId es null/undefined');
            return res.status(401).json({ success: false, error: 'Usuario no autenticado' });
        }
        
        let query = supabase
            .from('conjuntos_datos')
            .select(summaryOnly ? 'id, nombre, entity_id, commitment_id, created_at, fecha_importacion' : '*')
            .eq('is_active', true);

        // Compartir por entidad/compromiso; si no hay contexto, mantener privado por usuario
        if (entity_id && commitment_id) {
            console.log('🔍 Compartiendo dataset por entity_id:', entity_id, 'commitment_id:', commitment_id);
            query = query.eq('entity_id', entity_id).eq('commitment_id', commitment_id);
        } else if (userId) {
            console.log('🔍 Sin contexto de entidad/compromiso, filtrando por usuario:', userId);
            query = query.eq('user_id', userId);
        }
        
        // Verificar query SQL generado
        console.log('🔍 Executing query for conjuntos_datos...');
        
        const { data, error } = await query
            .order('fecha_importacion', { ascending: false })
            .limit(1);
        
        console.log('🔍 Query result:', { 
            dataCount: data?.length || 0, 
            error: error?.message,
            errorDetails: error,
            firstRecord: data?.[0] ? {
                id: data[0].id,
                nombre: data[0].nombre,
                entity_id: data[0].entity_id,
                commitment_id: data[0].commitment_id,
                hasSheets: !!data[0].data?.sheets
            } : null
        });

        if (error) {
            console.error('❌ Error al obtener el último conjunto de datos:', error);
            console.error('❌ Error details:', JSON.stringify(error, null, 2));
            return res.status(500).json({ success: false, error: error.message });
        }

        if (data && data.length > 0) {
            const conjunto = data[0];
            
            console.log('✅ Conjunto encontrado, procesando datos...');
            
            if (summaryOnly) {
                return res.json({
                    success: true,
                    data: {
                        id: conjunto.id,
                        filename: conjunto.nombre,
                        status: 'processed',
                        sheets_data: [],
                        uploadedAt: conjunto.created_at,
                        summary: true
                    }
                });
            }

            // Convertir al formato que espera el frontend
            const responseData = {
                id: conjunto.id,
                filename: conjunto.nombre,
                status: 'processed',
                sheets_data: conjunto.data?.sheets?.map(sheet => {
                    // Combinar encabezados con datos para facilitar extracción de años
                    const allData = [sheet.columns || [], ...sheet.data];
                    return {
                        name: sheet.sheetName,
                        data: allData, // Incluir encabezados como primera fila
                        rows: sheet.rows,
                        columns: sheet.columns
                    };
                }) || [],
                uploadedAt: conjunto.created_at,
                totalSheets: conjunto.data?.totalSheets || 0
            };
            
            console.log('✅ Datos procesados exitosamente, sheets_count:', responseData.sheets_data.length);
            
            res.json({
                success: true,
                data: responseData
            });
        } else {
            console.log('⚠️ No se encontraron conjuntos de datos para el usuario:', userId);
            // Devolver 200 con datos vacíos en lugar de 404 para mejor manejo en el frontend
            res.json({
                success: true,
                data: {
                    id: null,
                    filename: null,
                    status: 'empty',
                    sheets_data: [],
                    uploadedAt: null,
                    totalSheets: 0,
                    message: 'No se encontraron conjuntos de datos para esta entidad y compromiso.'
                }
            });
        }
    } catch (error) {
        console.error('❌❌❌ Error en /api/excel/latest:', error);
        console.error('❌ Stack trace:', error.stack);
        res.status(500).json({ success: false, error: 'Error interno del servidor.', details: error.message });
    }
});

// Endpoint para guardar datos procesados temporalmente
app.post('/api/excel/save-temp-data', async (req, res) => {
    try {
        const userId = getAuthenticatedUserId(req);
        const { files, mappings, entity_id, commitment_id } = req.body;
        
        console.log('💾 Save temp data request - User ID:', userId, 'Entity ID:', entity_id, 'Commitment ID:', commitment_id);
        
        if (!userId) {
            return res.status(401).json({ success: false, error: 'Usuario no autenticado' });
        }
        
        if (!files || files.length === 0) {
            return res.status(400).json({ success: false, error: 'No hay archivos para guardar' });
        }

        // Desactivar datasets anteriores según entidad/compromiso (compartidos) o por usuario (fallback)
        let deactivateQuery = supabase
            .from('conjuntos_datos')
            .update({ is_active: false });

        if (entity_id && commitment_id) {
            console.log('🔍 Desactivando datasets previos para entity_id:', entity_id, 'commitment_id:', commitment_id);
            deactivateQuery = deactivateQuery.eq('entity_id', entity_id).eq('commitment_id', commitment_id);
        } else if (userId) {
            console.log('🔍 Sin contexto de entidad/compromiso, desactivando por usuario:', userId);
            deactivateQuery = deactivateQuery.eq('user_id', userId);
        }

        const { error: deactivateError } = await deactivateQuery;

        if (deactivateError) {
            console.error('Error desactivando datasets anteriores:', deactivateError);
        }

        const processedFiles = [];

        for (const file of files) {
            try {
                console.log('💾 Guardando archivo:', file.filename, 'con contexto:', { entity_id, commitment_id });
                
                // Preparar datos del dataset con contexto
                const datasetData = {
                    nombre: file.filename,
                    tipo: 'balance_comprobacion',
                    fecha_importacion: new Date().toISOString(),
                    total_debitos: 0, // Se calculará después del mapeo
                    total_creditos: 0, // Se calculará después del mapeo
                    estado: 'subido',
                    user_id: userId,
                    archivo_original: file.filename,
                    is_active: true,
                    data: {
                        sheets: file.sheets,
                        totalSheets: file.totalSheets,
                        totalRows: file.totalRows,
                        filename: file.filename
                    }
                };

                // Agregar entity_id y commitment_id si están disponibles
                if (entity_id) {
                    datasetData.entity_id = entity_id;
                }
                if (commitment_id) {
                    datasetData.commitment_id = commitment_id;
                }

                // Guardar directamente en la base de datos
                const { data: dataset, error: datasetError } = await supabase
                    .from('conjuntos_datos')
                    .insert([datasetData])
                    .select()
                    .single();

                if (datasetError) {
                    console.error('Error guardando dataset:', datasetError);
                    return res.status(500).json({ success: false, error: 'Error guardando en base de datos' });
                }

                processedFiles.push({
                    filename: file.filename,
                    datasetId: dataset.id,
                    sheets: file.sheets,
                    totalSheets: file.totalSheets,
                    totalRows: file.totalRows
                });

            } catch (error) {
                console.error(`Error guardando archivo ${file.filename}:`, error);
                return res.status(500).json({ success: false, error: `Error guardando archivo ${file.filename}` });
            }
        }

        res.json({
            success: true,
            message: 'Datos guardados correctamente',
            files: processedFiles
        });

    } catch (error) {
        console.error('Error guardando datos temporales:', error);
        res.status(500).json({ success: false, error: 'Error guardando datos' });
    }
});

// Endpoint para procesar el mapeo de columnas y guardar cuentas
app.post('/api/excel/process-mapping', async (req, res) => {
    try {
        const { mappingData, fileId } = req.body;
        
        console.log('🔄 Procesando mapeo de columnas...');
        console.log('📊 Mapping data:', mappingData);
        console.log('🆔 File ID:', fileId);

        if (!mappingData || !fileId) {
            return res.status(400).json({ 
                success: false, 
                error: 'Faltan datos de mapeo o ID del archivo' 
            });
        }

        // Obtener el conjunto de datos de la base de datos
        const userId = getAuthenticatedUserId(req);
        
        const { data: conjuntoData, error: conjuntoError } = await supabase
            .from('conjuntos_datos')
            .select('*')
            .eq('id', fileId)
            .single();

        if (conjuntoError) {
            console.error('Error obteniendo conjunto de datos:', conjuntoError);
            return res.status(500).json({ 
                success: false, 
                error: 'Error obteniendo datos del Excel' 
            });
        }

        if (!conjuntoData) {
            return res.status(404).json({ 
                success: false, 
                error: 'No se encontraron datos de Excel o no tienes permiso para acceder' 
            });
        }

        const conjunto = conjuntoData; // <- Ya no es array, es objeto directo
        console.log('📋 Procesando conjunto:', conjunto.nombre);

        // Extraer las cuentas del Excel usando el mapeo
        const extractedAccounts = await extractAccountsFromExcel(conjunto, mappingData);
        
        console.log('✅ Cuentas extraídas:', extractedAccounts.length);

        // Guardar las cuentas procesadas en la tabla 'cuentas_contables'
        try {
            const accountsToInsert = extractedAccounts.map(account => ({
                conjunto_id: conjunto.id,
                numero_cuenta: (account.number || '').toString().substring(0, 20),
                nombre_cuenta: (account.name || '').toString().substring(0, 255),
                debito_actual: account.debit || 0,
                credito_actual: account.credit || 0,
                debito_anterior: account.previousYearDebit || 0,
                credito_anterior: account.previousYearCredit || 0,
                clasificado: false,
                entity_id: conjunto.entity_id || null,
                commitment_id: conjunto.commitment_id || null,
                meta: {
                    ...(account.meta || {}),
                    ls: account.ls ? account.ls.toString().trim() : '',
                    // Guardar los valores originales del Excel para usarlos luego
                    currentYearOriginal: account.currentYearOriginal,
                    previousYearOriginal: account.previousYearOriginal
                },
                created_at: new Date().toISOString()
            }));

            const { data: insertedAccounts, error: insertError } = await supabase
                .from('cuentas_contables')
                .insert(accountsToInsert)
                .select();

            if (insertError) {
                console.error('Error insertando cuentas contables:', insertError);
                console.log('⚠️ Las cuentas se procesaron pero no se guardaron en la tabla cuentas_contables');
            } else {
                console.log(`✅ ${insertedAccounts.length} cuentas guardadas en cuentas_contables.`);
            }

            // Actualizar el conjunto_datos con estado procesado
            const { error: updateConjuntoError } = await supabase
                .from('conjuntos_datos')
                .update({ 
                    estado: 'procesado',
                    updated_at: new Date().toISOString()
                })
                .eq('id', conjunto.id);

            if (updateConjuntoError) {
                console.error('Error actualizando estado del conjunto de datos:', updateConjuntoError);
            }

        } catch (insertError) {
            console.error('Error general al guardar cuentas procesadas:', insertError);
        }
        
        res.json({
            success: true,
            message: 'Mapeo procesado correctamente',
            extractedAccounts: extractedAccounts.length,
            accounts: extractedAccounts
        });
        
    } catch (error) {
        console.error('Error en /api/excel/process-mapping:', error);
        res.status(500).json({ 
            success: false, 
            error: 'Error interno del servidor: ' + error.message 
        });
    }
});

// Endpoint para previsualizar archivos Excel (sin guardar en BD)
app.post('/api/excel/preview', upload.array('files', 5), async (req, res) => {
    try {
        const files = req.files || [];
        
        if (files.length === 0) {
            return res.status(400).json({ 
                success: false, 
                error: 'No se proporcionaron archivos' 
            });
        }

        const previews = [];

        for (const file of files) {
            try {
                // Procesar el archivo Excel para previsualización
                const workbook = xlsx.read(file.buffer, { type: 'buffer' });
                const preview = generatePreview(workbook, file.originalname);
                
                previews.push(preview);

            } catch (error) {
                console.error(`Error procesando preview ${file.originalname}:`, error);
                previews.push({
                    success: false,
                    fileName: file.originalname,
                    error: `Error procesando archivo: ${error.message}`
                });
            }
        }

        res.json({
            success: true,
            previews: previews
        });

    } catch (error) {
        console.error('Error en /api/excel/preview:', error);
        res.status(500).json({ 
            success: false, 
            error: 'Error procesando archivos' 
        });
    }
});

// Función para generar previsualización de Excel
function generatePreview(workbook, filename) {
    const preview = {
        success: true,
        fileName: filename,
        sheets: [],
        totalSheets: workbook.SheetNames.length
    };

    try {
        workbook.SheetNames.forEach((sheetName, index) => {
            const worksheet = workbook.Sheets[sheetName];
            const jsonData = xlsx.utils.sheet_to_json(worksheet, { header: 1 });
            
            if (jsonData.length > 0) {
                const sheetPreview = {
                    name: sheetName,
                    index: index,
                    headers: jsonData[0] || [],
                    totalRows: jsonData.length,
                    totalColumns: jsonData[0] ? jsonData[0].length : 0,
                    previewData: jsonData.slice(0, 6), // Primeras 6 filas para previsualización
                    detectedType: identifySheetType(sheetName, jsonData[0])
                };
                
                preview.sheets.push(sheetPreview);
            }
        });

    } catch (error) {
        console.error('Error generando preview:', error);
        preview.success = false;
        preview.error = error.message;
    }

    return preview;
}

// Función de análisis estilo CaseWare IDEA
function analyzeExcelLikeCaseWare(workbook, filename) {
    const analysis = {
        success: true,
        fileName: filename,
        fileType: 'Unknown',
        sheets: [],
        auditFindings: [],
        dataQuality: {},
        statistics: {},
        accounts: [],
        totals: { debits: 0, credits: 0 },
        isBalanced: false,
        anomalies: [],
        recommendations: []
    };

    try {
        // Analizar cada hoja
        workbook.SheetNames.forEach((sheetName, index) => {
            const worksheet = workbook.Sheets[sheetName];
            const jsonData = xlsx.utils.sheet_to_json(worksheet, { header: 1 });
            
            const sheetAnalysis = analyzeSheetLikeCaseWare(sheetName, jsonData, index);
            analysis.sheets.push(sheetAnalysis);
            
            // Acumular totales
            if (sheetAnalysis.type === 'Trial Balance' || sheetAnalysis.type === 'Balance Sheet') {
                analysis.totals.debits += sheetAnalysis.totals.debits;
                analysis.totals.credits += sheetAnalysis.totals.credits;
                analysis.accounts.push(...sheetAnalysis.accounts);
            }
        });

        // Análisis global estilo CaseWare
        analysis.isBalanced = Math.abs(analysis.totals.debits - analysis.totals.credits) < 0.01;
        
        // Detectar tipo de archivo
        analysis.fileType = detectFileType(analysis.sheets);
        
        // Análisis de calidad de datos
        analysis.dataQuality = analyzeDataQuality(analysis.accounts);
        
        // Generar hallazgos de auditoría
        analysis.auditFindings = generateAuditFindings(analysis.accounts, analysis.totals);
        
        // Estadísticas
        analysis.statistics = {
            totalAccounts: analysis.accounts.length,
            totalSheets: analysis.sheets.length,
            zeroBalanceAccounts: analysis.accounts.filter(acc => 
                Math.abs(acc.debit - acc.credit) < 0.01).length,
            highValueAccounts: analysis.accounts.filter(acc => 
                Math.max(acc.debit, acc.credit) > 1000000).length
        };

        // Detectar anomalías
        analysis.anomalies = detectAnomalies(analysis.accounts);
        
        // Generar recomendaciones
        analysis.recommendations = generateRecommendations(analysis);

    } catch (error) {
        console.error('Error en análisis CaseWare:', error);
        analysis.success = false;
        analysis.error = error.message;
        
        // Asegurar que todas las propiedades tengan valores predeterminados
        analysis.statistics = analysis.statistics || {
            totalAccounts: 0,
            totalSheets: 0,
            zeroBalanceAccounts: 0,
            highValueAccounts: 0
        };
        analysis.dataQuality = analysis.dataQuality || {
            completeness: { withAccountNumber: '0%', withAccountName: '0%' },
            balanceAnalysis: { zeroBalance: '0%', negativeBalance: '0%' },
            score: 0
        };
        analysis.auditFindings = analysis.auditFindings || [];
        analysis.anomalies = analysis.anomalies || [];
        analysis.recommendations = analysis.recommendations || [];
    }

    return analysis;
}

// Analizar hoja individual estilo CaseWare
function analyzeSheetLikeCaseWare(sheetName, jsonData, sheetIndex) {
    const sheetAnalysis = {
        name: sheetName,
        type: 'Unknown',
        rows: jsonData.length,
        columns: jsonData[0] ? jsonData[0].length : 0,
        accounts: [],
        totals: { debits: 0, credits: 0 },
        hasHeaders: false,
        dataRange: null,
        quality: {}
    };

    // Detectar si tiene encabezados
    if (jsonData.length > 1) {
        sheetAnalysis.hasHeaders = detectHeaders(jsonData[0]);
        const dataStart = sheetAnalysis.hasHeaders ? 1 : 0;
        const dataRows = jsonData.slice(dataStart);
        
        // Identificar tipo de hoja
        sheetAnalysis.type = identifySheetType(sheetName, jsonData[0]);
        
        // Extraer cuentas si es balance o estado financiero
        if (sheetAnalysis.type === 'Trial Balance' || sheetAnalysis.type === 'Balance Sheet') {
            console.log(`📊 Analizando hoja: ${sheetName}`);
            console.log(`📋 Encabezados:`, jsonData[0]);
            
            const accounts = extractAccountsFromRows(dataRows, jsonData[0]);
            sheetAnalysis.accounts = accounts;
            
            console.log(`📈 Cuentas extraídas: ${accounts.length}`);
            console.log(`💰 Primeras 3 cuentas:`, accounts.slice(0, 3));
            
            // Calcular totales
            accounts.forEach(acc => {
                sheetAnalysis.totals.debits += acc.debit;
                sheetAnalysis.totals.credits += acc.credit;
            });
            
            console.log(`💵 Totales calculados: Débitos=${sheetAnalysis.totals.debits}, Créditos=${sheetAnalysis.totals.credits}`);
        }
        
        // Análisis de calidad
        sheetAnalysis.quality = analyzeSheetQuality(dataRows);
    }

    return sheetAnalysis;
}

// Detectar encabezados
function detectHeaders(firstRow) {
    const headerPatterns = ['cuenta', 'número', 'descripción', 'débito', 'crédito', 'saldo'];
    return firstRow.some(cell => 
        cell && typeof cell === 'string' && 
        headerPatterns.some(pattern => 
            cell.toLowerCase().includes(pattern)
        )
    );
}

// Identificar tipo de hoja
function identifySheetType(sheetName, headers) {
    const name = sheetName.toLowerCase();
    const headerStr = headers ? headers.join(' ').toLowerCase() : '';
    
    if (name.includes('balance') || name.includes('trial') || 
        headerStr.includes('débito') || headerStr.includes('crédito')) {
        return 'Trial Balance';
    } else if (name.includes('income') || name.includes('pérdidas') || 
               name.includes('ganancias')) {
        return 'Income Statement';
    } else if (name.includes('balance sheet') || name.includes('estado') || 
               name.includes('situación')) {
        return 'Balance Sheet';
    } else if (name.includes('cash') || name.includes('efectivo')) {
        return 'Cash Flow';
    }
    
    return 'Data Sheet';
}

// Extraer cuentas de las filas
function extractAccountsFromRows(dataRows, headers) {
    const accounts = [];
    const colMapping = mapColumns(headers);
    
    console.log(`🔍 Procesando ${dataRows.length} filas con mapeo:`, colMapping);
    
    dataRows.forEach((row, index) => {
        if (row && row.length > 0 && isValidAccountRow(row)) {
            let debitValue = 0;
            let creditValue = 0;
            
            // Extraer valores según el mapeo
            if (colMapping.debit >= 0 && colMapping.credit >= 0) {
                // Si hay columnas separadas de débito/crédito
                debitValue = extractValue(row, colMapping.debit);
                creditValue = extractValue(row, colMapping.credit);
            } else if (colMapping.debit >= 0) {
                // Si solo hay una columna (saldos), separar positivos/negativos
                const balanceValue = extractValue(row, colMapping.debit);
                if (balanceValue >= 0) {
                    debitValue = balanceValue;
                    creditValue = 0;
                } else {
                    debitValue = 0;
                    creditValue = Math.abs(balanceValue);
                }
            }
            
            const account = {
                row: index + 2, // +2 porque incluye encabezado y es 1-based
                number: extractAccountNumber(row, colMapping.number),
                name: extractAccountName(row, colMapping.name),
                debit: debitValue,
                credit: creditValue,
                balance: 0
            };
            
            account.balance = account.debit - account.credit;
            
            console.log(`📊 Fila ${index + 2}: ${account.number} - ${account.name} | Débito: ${account.debit} | Crédito: ${account.credit}`);
            
            if (account.number || account.name) {
                accounts.push(account);
            }
        }
    });
    
    console.log(`📈 Total cuentas procesadas: ${accounts.length}`);
    return accounts;
}

// Mapear columnas
function mapColumns(headers) {
    const mapping = { number: -1, name: -1, debit: -1, credit: -1 };
    
    if (!headers) return mapping;
    
    console.log(`🔍 Mapeando columnas para encabezados:`, headers);
    
    headers.forEach((header, index) => {
        if (header) {
            const h = header.toString().toLowerCase();
            
            // Número de cuenta (español e inglés) - buscar "Account Number" específicamente primero
            if (h === 'account number' || h === 'cuenta' || h === 'número') {
                mapping.number = index;
            }
            // Nombre de cuenta (español e inglés) - buscar "Account Name" específicamente primero
            else if (h === 'account name' || h === 'nombre' || h === 'descripción') {
                mapping.name = index;
            }
            // Débitos (español e inglés)
            else if (h.includes('débito') || h.includes('debe') || h.includes('debit')) {
                mapping.debit = index;
            }
            // Créditos (español e inglés)
            else if (h.includes('crédito') || h.includes('haber') || h.includes('credit')) {
                mapping.credit = index;
            }
        }
    });
    
    // Si no se encontraron débitos/créditos específicos, intentar con columnas de año
    if (mapping.debit === -1 && mapping.credit === -1) {
        headers.forEach((header, index) => {
            if (header) {
                const h = header.toString().toLowerCase();
                // Buscar columnas que parezcan años (ej: "Current Year (2024)")
                if (h.includes('current year') || h.includes('2024')) {
                    mapping.debit = index; // Asumir que la columna del año actual es débito
                }
                else if (h.includes('prior year') || h.includes('2023')) {
                    mapping.credit = index; // Asumir que la columna del año anterior es crédito
                }
            }
        });
    }
    
    console.log(`📍 Mapeo de columnas:`, mapping);
    return mapping;
}

function parseAccountMeta(meta) {
    if (!meta) return {};
    if (typeof meta === 'object') return meta;

    if (typeof meta === 'string') {
        try {
            const parsed = JSON.parse(meta);
            if (parsed && typeof parsed === 'object') {
                return parsed;
            }
        } catch (error) {
            console.warn('⚠️ No se pudo parsear meta JSON:', error?.message);
        }
    }

    return {};
}

function extractLSValue(account = {}) {
    if (!account) return '';

    const candidates = [account.ls, account.ls_value, account.grupo_ls, account.grupo, account.LS];
    for (const candidate of candidates) {
        if (candidate != null && candidate !== '') {
            const value = candidate.toString().trim();
            if (value) return value;
        }
    }

    // Revisar meta JSON (puede venir como objeto o string)
    const meta = account.meta;
    if (meta) {
        if (typeof meta === 'string') {
            try {
                const parsed = JSON.parse(meta);
                if (parsed && parsed.ls) {
                    const value = parsed.ls.toString().trim();
                    if (value) return value;
                }
            } catch (err) {
                console.warn('⚠️ No se pudo parsear meta.ls como JSON:', err?.message);
            }
        } else if (typeof meta === 'object' && meta.ls) {
            const value = meta.ls.toString().trim();
            if (value) return value;
        }
    }

    return '';
}

// Detectar mapeo de columnas para el endpoint de cuentas no asignadas
function detectColumnMapping(headers) {
    const mapping = {
        accountNumber: -1,
        accountName: -1,
        currentYear: -1,
        previousYear: -1,
        debit: -1,
        credit: -1,
        ls: -1
    };

    const numericHeaderIndexes = [];

    headers.forEach((header, index) => {
        if (header == null) return;

        const rawHeader = header.toString().trim();
        const h = rawHeader.toLowerCase();

        if (rawHeader && !isNaN(rawHeader)) {
            numericHeaderIndexes.push(index);
        }

        // Número de cuenta (detección exacta primero)
        if (rawHeader === 'Numero' || rawHeader === 'numero' || h.includes('numero') || h.includes('número') || h.includes('num') || h.includes('no.') || h === 'account number' || 
            h.includes('código') || h.includes('codigo') || h.includes('code') || h.includes('id') || h.includes('ref')) {
            mapping.accountNumber = index;
            return;
        }

        // Nombre de cuenta (detección exacta primero)
        if (rawHeader === 'Cuenta' || rawHeader === 'cuenta' || h.includes('nombre') || h.includes('descripción') || h.includes('descripcion') || h === 'account name' || h.includes('name') ||
            h.includes('concept') || h.includes('rubro') || h.includes('concepto')) {
            mapping.accountName = index;
            return;
        }

        // Columna llamada "Cuenta" suele ser nombre si ya existe número
        if (h === 'cuenta') {
            if (mapping.accountNumber >= 0 && mapping.accountNumber !== index) {
                mapping.accountName = index;
            } else {
                mapping.accountNumber = index;
            }
            return;
        }

        // Current Year (2024)
        if (h.includes('current year') || h.includes('2024')) {
            mapping.currentYear = index;
            mapping.debit = index;
            return;
        }

        // Previous Year (2023)
        if (h.includes('previous year') || h.includes('2023') || h.includes('prior year')) {
            mapping.previousYear = index;
            mapping.credit = index;
            return;
        }

        // Débitos
        if (h.includes('débito') || h.includes('debe') || h.includes('debit')) {
            mapping.debit = index;
            return;
        }

        // Créditos
        if (h.includes('crédito') || h.includes('haber') || h.includes('credit')) {
            mapping.credit = index;
            return;
        }

        // LS (Grupo) - detección exacta primero
        if (rawHeader === 'LS' || rawHeader === 'ls' || /(\b|\s)ls(\b|\s|\()/i.test(rawHeader) || h.includes('grupo ls') || h.includes('ls (grupo') ||
            h.includes('grupo') || h.includes('clasificación') || h.includes('clasificacion') || h.includes('categoria') ||
            h.includes('categoría') || h.includes('tipo') || h === 'l.s.' || h === 'l.s') {
            mapping.ls = index;
            return;
        }
        
        // Si no se encuentra LS explícitamente, asumir que la primera columna es LS
        // (ya que el usuario indica que LS es la primera columna con números como 130, 140)
        if (mapping.ls < 0 && index === 0) {
            mapping.ls = 0;
            return;
        }
    });

    if (mapping.accountName < 0 && mapping.accountNumber >= 0) {
        const fallbackNameIndex = mapping.accountNumber + 1;
        if (fallbackNameIndex < headers.length) {
            mapping.accountName = fallbackNameIndex;
        }
    }

    if (mapping.currentYear < 0 && numericHeaderIndexes.length) {
        mapping.currentYear = numericHeaderIndexes[0];
        mapping.debit = numericHeaderIndexes[0];
    }

    if (mapping.previousYear < 0 && numericHeaderIndexes.length > 1) {
        mapping.previousYear = numericHeaderIndexes[1];
    }

    if (mapping.credit < 0 && mapping.previousYear >= 0) {
        mapping.credit = mapping.previousYear;
    }

    // Fallback extra: cuando la primera columna es LS y no se detectaron
    // correctamente número de cuenta / nombre / columnas de año, asumir
    // estructura típica: [LS, Numero, Cuenta, Año actual, Año anterior]
    if (Array.isArray(headers) && headers.length >= 3) {
        const hasLsInFirstColumn = mapping.ls === 0;

        if (hasLsInFirstColumn && mapping.accountNumber < 0) {
            mapping.accountNumber = 1; // Columna "Numero"
        }

        if (mapping.accountName < 0 && mapping.accountNumber >= 0) {
            const nameIndex = mapping.accountNumber + 1;
            if (nameIndex < headers.length) {
                mapping.accountName = nameIndex; // Columna "Cuenta"
            }
        }

        // Si aún no se detectaron columnas de año, usar las que siguen al nombre
        const baseIndex = mapping.accountName >= 0 ? mapping.accountName + 1 : 3;
        if (mapping.currentYear < 0 && baseIndex < headers.length) {
            mapping.currentYear = baseIndex;
            mapping.debit = mapping.debit < 0 ? baseIndex : mapping.debit;
        }

        if (mapping.previousYear < 0 && baseIndex + 1 < headers.length) {
            mapping.previousYear = baseIndex + 1;
            if (mapping.credit < 0) {
                mapping.credit = mapping.previousYear;
            }
        }
    }

    console.log('📍 Mapeo detectado:', mapping);
    return mapping;
}

// Validar fila de cuenta
function isValidAccountRow(row) {
    // No es fila válida si está vacía o solo tiene números sin texto
    const hasText = row.some(cell => cell && typeof cell === 'string' && cell.trim().length > 0);
    const hasNumbers = row.some(cell => cell && !isNaN(cell));
    return hasText || hasNumbers;
}

// Extraer número de cuenta
function extractAccountNumber(row, colIndex) {
    if (colIndex >= 0 && row[colIndex]) {
        const value = row[colIndex].toString().trim();
        // Extraer solo números si es texto mixto
        const numbers = value.match(/\d+/);
        return numbers ? numbers[0] : value;
    }
    return '';
}

// Extraer nombre de cuenta
function extractAccountName(row, colIndex) {
    if (colIndex >= 0 && row[colIndex]) {
        return row[colIndex].toString().trim();
    }
    return '';
}

// Extraer valor numérico
function extractValue(row, colIndex) {
    if (colIndex >= 0 && row[colIndex]) {
        const value = parseFloat(row[colIndex]);
        return isNaN(value) ? 0 : value;
    }
    return 0;
}

// Extraer valor LS desde una fila de Excel como texto (para códigos como "130", "140")
function extractLSValueFromRow(row, colIndex) {
    if (colIndex >= 0 && row[colIndex]) {
        let value = row[colIndex];
        
        // Si es un número, convertirlo a texto
        if (typeof value === 'number') {
            value = value.toString();
        }
        
        // Limpiar espacios y caracteres extraños
        value = value.toString().trim();
        
        // Eliminar caracteres no numéricos excepto puntos
        value = value.replace(/[^\d.]/g, '');
        
        return value;
    }
    return '';
}

// Detectar tipo de archivo
function detectFileType(sheets) {
    const hasTrialBalance = sheets.some(s => s.type === 'Trial Balance');
    const hasIncomeStatement = sheets.some(s => s.type === 'Income Statement');
    const hasBalanceSheet = sheets.some(s => s.type === 'Balance Sheet');
    
    if (hasTrialBalance && hasIncomeStatement && hasBalanceSheet) {
        return 'Financial Statements Package';
    } else if (hasTrialBalance) {
        return 'Trial Balance';
    } else if (hasIncomeStatement) {
        return 'Income Statement';
    } else if (hasBalanceSheet) {
        return 'Balance Sheet';
    }
    
    return 'General Data';
}

// Análisis de calidad de datos
function analyzeDataQuality(accounts) {
    const total = accounts.length;
    const withNumber = accounts.filter(acc => acc.number).length;
    const withName = accounts.filter(acc => acc.name).length;
    const withZeroBalance = accounts.filter(acc => Math.abs(acc.balance) < 0.01).length;
    const withNegativeBalance = accounts.filter(acc => acc.balance < 0).length;
    
    return {
        completeness: {
            withAccountNumber: (withNumber / total * 100).toFixed(1) + '%',
            withAccountName: (withName / total * 100).toFixed(1) + '%'
        },
        balanceAnalysis: {
            zeroBalance: (withZeroBalance / total * 100).toFixed(1) + '%',
            negativeBalance: (withNegativeBalance / total * 100).toFixed(1) + '%'
        },
        score: calculateDataQualityScore(accounts)
    };
}

// Calcular score de calidad
function calculateDataQualityScore(accounts) {
    let score = 100;
    const total = accounts.length;
    
    // Penalizar datos faltantes
    score -= (accounts.filter(acc => !acc.number).length / total) * 20;
    score -= (accounts.filter(acc => !acc.name).length / total) * 15;
    
    // Penalizar inconsistencias
    score -= (accounts.filter(acc => acc.debit > 0 && acc.credit > 0).length / total) * 25;
    
    return Math.max(0, Math.round(score));
}

// Generar hallazgos de auditoría
function generateAuditFindings(accounts, totals) {
    const findings = [];
    
    // Verificar balance
    if (Math.abs(totals.debits - totals.credits) > 0.01) {
        findings.push({
            type: 'Error',
            severity: 'High',
            description: 'Balance no cuadra',
            detail: `Débitos: $${totals.debits.toLocaleString()}, Créditos: $${totals.credits.toLocaleString()}`,
            recommendation: 'Revisar cálculos y registros contables'
        });
    }
    
    // Detectar cuentas sin número
    const withoutNumber = accounts.filter(acc => !acc.number);
    if (withoutNumber.length > 0) {
        findings.push({
            type: 'Warning',
            severity: 'Medium',
            description: 'Cuentas sin número',
            detail: `${withoutNumber.length} cuentas no tienen número de cuenta`,
            recommendation: 'Asignar números de cuenta según catálogo contable'
        });
    }
    
    // Detectar valores inusualmente altos
    const highValues = accounts.filter(acc => Math.max(acc.debit, acc.credit) > 10000000);
    if (highValues.length > 0) {
        findings.push({
            type: 'Information',
            severity: 'Low',
            description: 'Cuentas con valores altos',
            detail: `${highValues.length} cuentas superan los $10,000,000`,
            recommendation: 'Verificar transacciones de alto valor'
        });
    }
    
    return findings;
}

// Detectar anomalías
function detectAnomalies(accounts) {
    const anomalies = [];
    
    // Cuentas con débito y crédito simultáneos
    const bothSides = accounts.filter(acc => acc.debit > 0 && acc.credit > 0);
    if (bothSides.length > 0) {
        anomalies.push({
            type: 'Double Entry',
            count: bothSides.length,
            description: 'Cuentas con valores en ambas columnas'
        });
    }
    
    // Cuentas con saldos negativos inusuales
    const negativeSaldos = accounts.filter(acc => acc.balance < -1000);
    if (negativeSaldos.length > 0) {
        anomalies.push({
            type: 'Negative Balance',
            count: negativeSaldos.length,
            description: 'Cuentas con saldos deudores negativos significativos'
        });
    }
    
    return anomalies;
}

// Generar recomendaciones
function generateRecommendations(analysis) {
    const recommendations = [];
    
    if (!analysis.isBalanced) {
        recommendations.push('Revisar el balance de comprobación para asegurar que débitos = créditos');
    }
    
    if (analysis.dataQuality.score < 80) {
        recommendations.push('Mejorar la calidad de los datos: completar números y nombres de cuentas');
    }
    
    if (analysis.statistics.zeroBalanceAccounts > analysis.statistics.totalAccounts * 0.1) {
        recommendations.push('Revisar cuentas con saldo cero - podrían ser innecesarias');
    }
    
    recommendations.push('Considerar realizar análisis de tendencia para detectar variaciones inusuales');
    recommendations.push('Documentar los hallazgos de auditoría para seguimiento');
    
    return recommendations;
}

// Analizar calidad de hoja
function analyzeSheetQuality(dataRows) {
    const totalRows = dataRows.length;
    const emptyRows = dataRows.filter(row => !row || row.every(cell => !cell)).length;
    const validRows = totalRows - emptyRows;
    
    return {
        totalRows,
        emptyRows,
        validRows,
        completeness: ((validRows / totalRows) * 100).toFixed(1) + '%'
    };
}

// Endpoint para guardar cuentas y saldos
app.post('/api/excel/save-accounts', async (req, res) => {
    try {
        const { accounts, totalDebits, totalCredits, fileName } = req.body;
        const userId = getAuthenticatedUserId(req);
        
        if (!accounts || !Array.isArray(accounts)) {
            return res.status(400).json({ success: false, error: 'Datos de cuentas inválidos' });
        }

        if (userId) {
            const { error: deactivateError } = await supabase
                .from('conjuntos_datos')
                .update({ is_active: false })
                .eq('user_id', userId);

            if (deactivateError) {
                console.warn('⚠️ Error desactivando datasets anteriores (save-accounts):', deactivateError);
            }
        }

        // Crear registro del conjunto de datos
        const { data: dataset, error: datasetError } = await supabase
            .from('conjuntos_datos')
            .insert([{
                nombre: fileName,
                tipo: 'balance_comprobacion',
                fecha_importacion: new Date().toISOString(),
                total_debitos: totalDebits,
                total_creditos: totalCredits,
                estado: 'procesado',
                user_id: userId,
                importado_por: userId, // <- Guardar quién importó
                is_active: true
            }])
            .select()
            .single();

        if (datasetError) throw datasetError;

        // Guardar cuentas individuales
        const accountsToInsert = accounts.map(account => ({
            conjunto_id: dataset.id,
            numero_cuenta: account.number,
            nombre_cuenta: account.name,
            debito_actual: account.currentYearDebit,
            credito_actual: account.currentYearCredit,
            debito_anterior: account.previousYearDebit,
            credito_anterior: account.previousYearCredit,
            saldo: account.currentYearDebit - account.currentYearCredit,
            entity_id: dataset.entity_id || null,
            commitment_id: dataset.commitment_id || null,
            fecha_creacion: new Date().toISOString()
        }));

        const { data: savedAccounts, error: accountsError } = await supabase
            .from('cuentas_contables')
            .insert(accountsToInsert)
            .select();

        if (accountsError) throw accountsError;

        res.json({
            success: true,
            message: 'Cuentas guardadas exitosamente',
            dataset: dataset,
            accounts: savedAccounts
        });

    } catch (error) {
        console.error('Error guardando cuentas:', error);
        res.status(500).json({ success: false, error: 'Error guardando cuentas' });
    }
});

// Endpoint para guardar clasificaciones de cuentas
app.post('/api/excel/save-classifications', async (req, res) => {
    try {
        const { classifications, accounts, datasetId } = req.body;
        
        if (!classifications || !accounts) {
            return res.status(400).json({ success: false, error: 'Datos de clasificación inválidos' });
        }

        // Actualizar clasificaciones de cuentas
        const updates = [];
        Object.keys(classifications).forEach(accountIndex => {
            const account = accounts[accountIndex];
            const classification = classifications[accountIndex];
            
            updates.push({
                id: account.id, // Asumiendo que tenemos el ID
                grupo_financiero: classification,
                fecha_clasificacion: new Date().toISOString(),
                clasificado: true
            });
        });

        // Actualizar en lote
        const { data: updatedAccounts, error: updateError } = await supabase
            .from('cuentas_contables')
            .upsert(updates)
            .select();

        if (updateError) throw updateError;

        // Generar estados financieros
        const financialStatements = generateFinancialStatements(accounts, classifications);
        
        // Guardar estados financieros
        const { data: savedStatements, error: statementsError } = await supabase
            .from('estados_financieros')
            .insert([{
                conjunto_id: datasetId,
                tipo: 'balance_general',
                datos: financialStatements.balanceSheet,
                fecha_generacion: new Date().toISOString(),
                version: 1
            }])
            .select();

        if (statementsError) throw statementsError;

        res.json({
            success: true,
            message: 'Clasificaciones guardadas exitosamente',
            accounts: updatedAccounts,
            statements: savedStatements
        });

    } catch (error) {
        console.error('Error guardando clasificaciones:', error);
        res.status(500).json({ success: false, error: 'Error guardando clasificaciones' });
    }
});

// Función auxiliar para generar estados financieros
function generateFinancialStatements(accounts, classifications) {
    const balanceSheet = {
        activo: { accounts: [], total: 0 },
        pasivo: { accounts: [], total: 0 },
        patrimonio: { accounts: [], total: 0 }
    };
    
    const incomeStatement = {
        ingresos: { accounts: [], total: 0 },
        gastos: { accounts: [], total: 0 }
    };

    accounts.forEach((account, index) => {
        const classification = classifications[index];
        const balance = account.currentYearDebit - account.currentYearCredit;
        
        if (classification === 'activo' || classification === 'pasivo' || classification === 'patrimonio') {
            balanceSheet[classification].accounts.push({
                ...account,
                balance: Math.abs(balance)
            });
            balanceSheet[classification].total += Math.abs(balance);
        } else if (classification === 'ingresos' || classification === 'gastos') {
            const result = classification === 'ingresos' ? 
                account.currentYearCredit - account.currentYearDebit :
                account.currentYearDebit - account.currentYearCredit;
            
            incomeStatement[classification].accounts.push({
                ...account,
                result: Math.abs(result)
            });
            incomeStatement[classification].total += Math.abs(result);
        }
    });

    return { balanceSheet, incomeStatement };
}

// Endpoint para obtener conjuntos de datos
app.get('/api/excel/datasets', async (req, res) => {
    try {
        const userId = getAuthenticatedUserId(req);
        const { entity_id, commitment_id } = req.query;
        
        console.log('🔍🔍🔍 DIAGNÓSTICO /api/excel/datasets:');
        console.log('  userId:', userId);
        console.log('  entity_id:', entity_id);
        console.log('  commitment_id:', commitment_id);
        
        if (!userId) {
            console.error('❌ ERROR: userId es null/undefined');
            return res.status(401).json({ success: false, error: 'Usuario no autenticado' });
        }
        
        // Primero obtener los conjuntos de datos
        console.log('🔍 Consultando conjuntos_datos...');
        let query = supabase
            .from('conjuntos_datos')
            .select(`
                *,
                cuentas_contables (
                    id,
                    numero_cuenta,
                    nombre_cuenta,
                    saldo,
                    grupo_financiero
                )
            `)
            .eq('is_active', true);

        // Compartir por entidad/compromiso; si no hay contexto, mantener privado por usuario
        if (entity_id && commitment_id) {
            console.log('🔍 Compartiendo datasets por entity_id:', entity_id, 'commitment_id:', commitment_id);
            query = query.eq('entity_id', entity_id).eq('commitment_id', commitment_id);
        } else if (userId) {
            console.log('🔍 Sin contexto de entidad/compromiso, filtrando por usuario:', userId);
            query = query.eq('user_id', userId);
        }

        const { data: datasets, error: datasetsError } = await query
            .order('fecha_importacion', { ascending: false })
            .limit(1);

        if (datasetsError) {
            console.error('❌ Error consultando conjuntos_datos:', datasetsError);
            console.error('❌ Error details:', JSON.stringify(datasetsError, null, 2));
            throw datasetsError;
        }

        console.log('📊 Datasets obtenidos:', datasets?.length || 0);
        if (datasets && datasets.length > 0) {
            console.log('🔍 Primer dataset:', {
                id: datasets[0].id,
                importado_por: datasets[0].importado_por,
                nombre: datasets[0].nombre
            });
        }

        // Si hay datasets, obtener información de usuarios por separado
        if (datasets && datasets.length > 0) {
            // Obtener IDs únicos de usuarios desde user_id (importado_por está vacío)
            const userIds = [...new Set(datasets.map(d => d.user_id).filter(Boolean))];
            
            console.log('👤 IDs de usuarios encontrados:', userIds);
            
            if (userIds.length > 0) {
                // Obtener usuarios desde la tabla users - intentar con full_name específicamente
                let users = null;
                let usersError = null;
                
                // Opción 1: Intentar con raw_user_meta_data y full_name
                const { data: users1, error: error1 } = await supabase
                    .from('users')
                    .select('id, email, raw_user_meta_data, full_name')
                    .in('id', userIds);
                
                if (!error1 && users1) {
                    users = users1;
                    console.log('✅ Usuarios encontrados con raw_user_meta_data');
                } else {
                    console.log('❌ Error con raw_user_meta_data, intentando solo full_name...');
                    // Opción 2: Intentar específicamente con full_name
                    const { data: users2, error: error2 } = await supabase
                        .from('users')
                        .select('id, email, full_name')
                        .in('id', userIds);
                    
                    if (!error2 && users2) {
                        users = users2;
                        console.log('✅ Usuarios encontrados con full_name');
                    } else {
                        console.log('❌ Error con full_name, usando solo email...');
                        // Opción 3: Último fallback - solo email
                        const { data: users3, error: error3 } = await supabase
                                .from('users')
                                .select('id, email')
                                .in('id', userIds);
                            
                            if (!error3 && users3) {
                            users = users3;
                            console.log('✅ Usuarios encontrados con email únicamente');
                        } else {
                            usersError = error3 || error2 || error1;
                        }
                    }
                }
                
                console.log('🔍 Usuarios encontrados:', users?.length || 0);
                if (users) {
                    console.log('👤 Primer usuario completo:', users[0]);
                    console.log('📋 Campos disponibles:', Object.keys(users[0]));
                    console.log('🔍 Valores de nombre:', {
                        full_name: users[0].full_name,
                        name: users[0].name,
                        email: users[0].email,
                        raw_user_meta_data: users[0].raw_user_meta_data
                    });
                }
                
                if (!usersError && users) {
                    // Crear mapa de usuarios para lookup rápido
                    const userMap = users.reduce((map, user) => {
                        // Extraer nombre desde múltiples campos en orden de preferencia
                        let userName = user.email || 'Usuario';
                        
                        // 1. Priorizar full_name sobre todo
                        if (user.full_name) {
                            userName = user.full_name;
                            console.log(`📛 Nombre desde full_name: ${userName}`);
                        }
                        // 2. Intentar desde raw_user_meta_data (JSON)
                        else if (user.raw_user_meta_data) {
                            try {
                                const metaData = typeof user.raw_user_meta_data === 'string' 
                                    ? JSON.parse(user.raw_user_meta_data) 
                                    : user.raw_user_meta_data;
                                userName = metaData.name || metaData.nombre || metaData.display_name || metaData.full_name || user.email || 'Usuario';
                                console.log(`📛 Nombre desde raw_user_meta_data: ${userName}`);
                            } catch (e) {
                                console.warn('⚠️ Error parseando raw_user_meta_data:', e);
                            }
                        }
                        // 3. Extraer nombre del email como último fallback
                        if (userName === user.email && user.email) {
                            const emailName = user.email.split('@')[0];
                            userName = emailName.charAt(0).toUpperCase() + emailName.slice(1);
                            console.log(`📛 Nombre desde email: ${userName}`);
                        }
                        
                        map[user.id] = {
                            ...user,
                            name: userName,
                            full_name: user.full_name || userName
                        };
                        return map;
                    }, {});
                    
                    // Agregar información del usuario a cada dataset usando user_id
                    datasets.forEach(dataset => {
                        if (dataset.user_id && userMap[dataset.user_id]) {
                            dataset.users = userMap[dataset.user_id];
                            console.log(`✅ Dataset ${dataset.id}: Usuario asignado = ${userMap[dataset.user_id].name}`);
                        } else {
                            console.log(`❌ Dataset ${dataset.id}: No se encontró usuario para user_id=${dataset.user_id}`);
                        }
                    });
                } else {
                    console.error('❌ Error obteniendo usuarios:', usersError);
                }
            }
        }

        res.json({ success: true, data: datasets || [] });

    } catch (error) {
        console.error('Error obteniendo conjuntos de datos:', error);
        res.status(500).json({ success: false, error: 'Error obteniendo conjuntos de datos' });
    }
});

// Endpoint para eliminar un dataset completo (conjuntos de datos y relacionados)
// Elimina un dataset (conjuntos_datos) y todas sus tablas dependientes en orden:
// primero las tablas hijas, luego las que referencian directamente a conjuntos_datos,
// y al final el dataset. Lo reutilizan DELETE /api/conjuntos/:id y el borrado en
// cascada de entidades.
//   account_assignments.account_id      -> cuentas_contables.id
//   ledger_integrity_rows.run_id        -> ledger_integrity_runs.id
//   financial_group_rows.snapshot_id    -> financial_group_snapshots.id
async function deleteDatasetCascade(datasetId) {
    const logChildError = (label, error) => {
        console.error(`Error eliminando ${label} del dataset ${datasetId}:`, error);
    };

    // Filas de ledger (hijas de ledger_integrity_runs)
    const { data: ledgerRuns } = await supabase
        .from('ledger_integrity_runs')
        .select('id')
        .eq('dataset_id', datasetId);

    const ledgerRunIds = (ledgerRuns || []).map(r => r.id);
    if (ledgerRunIds.length) {
        const { error: ledgerRowsError } = await supabase
            .from('ledger_integrity_rows')
            .delete()
            .in('run_id', ledgerRunIds);
        if (ledgerRowsError) logChildError('filas de ledger', ledgerRowsError);
    }

    const { error: ledgerError } = await supabase
        .from('ledger_integrity_runs')
        .delete()
        .eq('dataset_id', datasetId);
    if (ledgerError) logChildError('validaciones ledger', ledgerError);

    // Filas de grupos financieros (hijas de financial_group_snapshots)
    const { data: snapshots } = await supabase
        .from('financial_group_snapshots')
        .select('id')
        .eq('dataset_id', datasetId);

    const snapshotIds = (snapshots || []).map(s => s.id);
    if (snapshotIds.length) {
        const { error: groupRowsError } = await supabase
            .from('financial_group_rows')
            .delete()
            .in('snapshot_id', snapshotIds);
        if (groupRowsError) logChildError('filas de grupos financieros', groupRowsError);
    }

    const { error: snapshotsError } = await supabase
        .from('financial_group_snapshots')
        .delete()
        .eq('dataset_id', datasetId);
    if (snapshotsError) logChildError('snapshots de grupos financieros', snapshotsError);

    // Asignaciones antes que cuentas_contables por la FK account_id
    const { error: assignmentsError } = await supabase
        .from('account_assignments')
        .delete()
        .eq('dataset_id', datasetId);
    if (assignmentsError) logChildError('asignaciones', assignmentsError);

    const { error: adjustmentsError } = await supabase
        .from('ajustes_financieros')
        .delete()
        .eq('dataset_id', datasetId);
    if (adjustmentsError) logChildError('ajustes', adjustmentsError);

    const { error: estadosError } = await supabase
        .from('estados_financieros')
        .delete()
        .eq('conjunto_id', datasetId);
    if (estadosError) logChildError('estados financieros', estadosError);

    // Cuentas contables en lotes para que cada statement quede por debajo del
    // statement_timeout de Supabase en tablas grandes o sin índice en conjunto_id.
    const CUENTAS_BATCH = 500;
    let cuentasEliminadas = 0;
    while (true) {
        const { data: cuentasPage, error: cuentasSelectError } = await supabase
            .from('cuentas_contables')
            .select('id')
            .eq('conjunto_id', datasetId)
            .limit(CUENTAS_BATCH);

        if (cuentasSelectError) {
            logChildError('cuentas contables (select)', cuentasSelectError);
            break;
        }
        if (!cuentasPage || cuentasPage.length === 0) break;

        const { error: cuentasError } = await supabase
            .from('cuentas_contables')
            .delete()
            .in('id', cuentasPage.map(c => c.id));

        if (cuentasError) {
            logChildError('lote de cuentas contables', cuentasError);
            break;
        }
        cuentasEliminadas += cuentasPage.length;
        if (cuentasPage.length < CUENTAS_BATCH) break;
    }

    const { error: deleteError } = await supabase
        .from('conjuntos_datos')
        .delete()
        .eq('id', datasetId);

    if (deleteError) return { success: false, error: deleteError };
    return { success: true, cuentasEliminadas };
}

app.delete('/api/conjuntos/:id', requireDestructive, async (req, res) => {
    try {
        const datasetId = req.params.id;
        const userId = getAuthenticatedUserId(req);
        
        if (!datasetId) {
            return res.status(400).json({ success: false, error: 'ID del dataset es requerido' });
        }
        
        console.log(`🗑️ Eliminando dataset ${datasetId} para usuario ${userId}`);
        
        // 1. Verificar que el dataset exista y pertenezca al usuario
        const { data: dataset, error: datasetError } = await supabase
            .from('conjuntos_datos')
            .select('*')
            .eq('id', datasetId)
            .eq('user_id', userId)
            .single();
            
        if (datasetError || !dataset) {
            return res.status(404).json({ success: false, error: 'Dataset no encontrado o no pertenece al usuario' });
        }
        
        // Eliminar el dataset y todas sus dependencias en orden de FK
        const cascadeResult = await deleteDatasetCascade(datasetId);
        console.log(`🗑️ Cuentas contables eliminadas: ${cascadeResult.cuentasEliminadas || 0}`);

        if (!cascadeResult.success) {
            const deleteError = cascadeResult.error;
            console.error('Error eliminando dataset principal:', deleteError);
            return res.status(500).json({
                success: false,
                error: `Error eliminando el dataset principal: ${deleteError.message}`,
                details: deleteError.details || null,
                hint: deleteError.hint || null,
                code: deleteError.code || null
            });
        }

        console.log(`✅ Dataset ${datasetId} eliminado completamente`);
        
        // Limpiar cache de cuentas en memoria para este usuario
        const cacheKey = `accounts_${userId}`;
        if (accountsCache.has(cacheKey)) {
            accountsCache.delete(cacheKey);
            console.log(`🗑️ Cache de cuentas eliminado al borrar dataset para usuario: ${userId}`);
        }
        
        res.json({ 
            success: true, 
            message: 'Dataset eliminado exitosamente',
            deletedDataset: {
                id: dataset.id,
                nombre: dataset.nombre,
                archivo_original: dataset.archivo_original
            }
        });
        
    } catch (error) {
        console.error('Error eliminando dataset:', error);
        res.status(500).json({ 
            success: false, 
            error: error.message || 'Error eliminando dataset' 
        });
    }
});

// Endpoint para procesar archivos Excel temporalmente (sin guardar en BD)
app.post('/api/excel/process-temp', upload.array('files', 5), async (req, res) => {
    try {
        const files = req.files || [];
        const userId = getAuthenticatedUserId(req);
        const entityId = req.headers['entity-id'];
        const commitmentId = req.headers['commitment-id'];
        
        console.log('📡 Temp process request - Files:', files.length, 'User ID:', userId, 'Entity ID:', entityId, 'Commitment ID:', commitmentId);
        
        if (files.length === 0) {
            return res.status(400).json({ success: false, error: 'No se subieron archivos' });
        }
        
        if (!userId) {
            console.error('❌ Process - No user ID provided in headers');
            return res.status(401).json({ success: false, error: 'Usuario no autenticado. Se requiere una sesión válida.' });
        }

        // Validar tamaño máximo de archivos (10MB por archivo)
        const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB
        for (const file of files) {
            if (file.size > MAX_FILE_SIZE) {
                return res.status(400).json({ 
                    success: false, 
                    error: `El archivo ${file.originalname} excede el tamaño máximo de 10MB` 
                });
            }
        }

        // Validar número máximo de filas (50,000 filas por archivo)
        const MAX_ROWS = 50000;
        const processedFiles = [];

        for (const file of files) {
            try {
                console.log('📄 Procesando archivo temporal:', file.originalname, 'Tamaño:', file.size);
                
                if (!file.buffer) {
                    throw new Error('No se pudo leer el contenido del archivo');
                }

                const workbook = xlsx.read(file.buffer, { type: 'buffer' });
                const sheetNames = workbook.SheetNames;
                
                if (sheetNames.length === 0) {
                    return res.status(400).json({ success: false, error: 'El archivo Excel no contiene hojas' });
                }

                // Procesar todas las hojas
                const sheetsData = [];
                let totalRows = 0;

                for (const sheetName of sheetNames) {
                    const sheet = workbook.Sheets[sheetName];
                    const jsonData = xlsx.utils.sheet_to_json(sheet, { header: 1 });
                    
                    if (jsonData.length > 0) {
                        const columns = jsonData[0] || [];
                        const dataRows = jsonData.slice(1).filter(row => row && row.some(cell => cell !== null && cell !== ''));
                        
                        // Validar límite de filas
                        if (dataRows.length > MAX_ROWS) {
                            return res.status(400).json({ 
                                success: false, 
                                error: `La hoja "${sheetName}" tiene ${dataRows.length} filas. El máximo permitido es ${MAX_ROWS}` 
                            });
                        }
                        
                        sheetsData.push({
                            sheetName: sheetName,
                            columns: columns,
                            data: dataRows,
                            rows: dataRows.length,
                            columnsCount: columns.length
                        });
                        
                        totalRows += dataRows.length;
                    }
                }

                processedFiles.push({
                    filename: file.originalname,
                    sheets: sheetsData,
                    totalSheets: sheetsData.length,
                    totalRows: totalRows
                });

            } catch (error) {
                console.error(`Error procesando archivo ${file.originalname}:`, error);
                return res.status(500).json({ success: false, error: `Error procesando archivo ${file.originalname}` });
            }
        }

        res.json({
            success: true,
            message: 'Archivos procesados temporalmente',
            files: processedFiles
        });

    } catch (error) {
        console.error('Error en procesamiento temporal:', error);
        res.status(500).json({ success: false, error: 'Error procesando archivos temporalmente' });
    }
});

// Endpoint para subir y procesar archivos Excel
app.post('/api/excel/upload', upload.array('files', 5), async (req, res) => {
    try {
        const files = req.files || [];
        const userId = getAuthenticatedUserId(req);
        const entityId = req.body.entity_id || req.headers['entity-id'];
        const commitmentId = req.body.commitment_id || req.headers['commitment-id'];
        
        console.log('📡 Upload request - Files:', files.length, 'User ID:', userId, 'Entity ID:', entityId, 'Commitment ID:', commitmentId);
        
        if (files.length === 0) {
            return res.status(400).json({ success: false, error: 'No se subieron archivos' });
        }
        
        if (!userId) {
            console.error('❌ Upload - No user ID provided in headers');
            return res.status(401).json({ success: false, error: 'Usuario no autenticado. Se requiere una sesión válida.' });
        }

        const processedFiles = [];

        // Desactivar datasets anteriores según entidad/compromiso (compartidos) o por usuario (fallback)
        let deactivateQuery = supabase
            .from('conjuntos_datos')
            .update({ is_active: false });

        if (entityId && commitmentId) {
            console.log('🔍 Desactivando datasets previos para entity_id:', entityId, 'commitment_id:', commitmentId);
            deactivateQuery = deactivateQuery.eq('entity_id', entityId).eq('commitment_id', commitmentId);
        } else if (userId) {
            console.log('🔍 Sin contexto de entidad/compromiso, desactivando datasets por usuario:', userId);
            deactivateQuery = deactivateQuery.eq('user_id', userId);
        }

        const { error: deactivateError } = await deactivateQuery;

        if (deactivateError) {
            console.error('Error desactivando datasets anteriores:', deactivateError);
        }

        for (const file of files) {
            if (!file.mimetype.includes('spreadsheet') && !file.originalname.endsWith('.xlsx') && !file.originalname.endsWith('.xls')) {
                return res.status(400).json({ success: false, error: 'Solo se permiten archivos Excel' });
            }

            try {
                const workbook = xlsx.read(file.buffer, { type: 'buffer' });
                const sheetNames = workbook.SheetNames;
                
                if (sheetNames.length === 0) {
                    return res.status(400).json({ success: false, error: 'El archivo Excel no contiene hojas' });
                }

                // Procesar todas las hojas
                const sheetsData = [];
                let totalRows = 0;

                for (const sheetName of sheetNames) {
                    const sheet = workbook.Sheets[sheetName];
                    const jsonData = xlsx.utils.sheet_to_json(sheet, { header: 1 });
                    
                    if (jsonData.length > 0) {
                        const columns = jsonData[0] || [];
                        const dataRows = jsonData.slice(1).filter(row => row && row.some(cell => cell !== null && cell !== ''));
                        
                        sheetsData.push({
                            sheetName: sheetName,
                            columns: columns,
                            data: dataRows,
                            rows: dataRows.length,
                            columnsCount: columns.length
                        });
                        
                        totalRows += dataRows.length;
                    }
                }

                // Guardar directamente en la base de datos con contexto de entidad/compromiso
                const datasetData = {
                    nombre: file.originalname,
                    tipo: 'balance_comprobacion',
                    fecha_importacion: new Date().toISOString(),
                    total_debitos: 0, // Se calculará después del mapeo
                    total_creditos: 0, // Se calculará después del mapeo
                    estado: 'subido',
                    user_id: userId,
                    archivo_original: file.originalname,
                    is_active: true,
                    data: {
                        sheets: sheetsData,
                        totalSheets: sheetsData.length,
                        totalRows: totalRows,
                        filename: file.originalname
                    }
                };

                // Agregar entity_id y commitment_id si están disponibles
                if (entityId) {
                    datasetData.entity_id = entityId;
                }
                if (commitmentId) {
                    datasetData.commitment_id = commitmentId;
                }

                const { data: dataset, error: datasetError } = await supabase
                    .from('conjuntos_datos')
                    .insert([datasetData])
                    .select()
                    .single();

                if (datasetError) {
                    console.error('Error guardando dataset:', datasetError);
                    return res.status(500).json({ success: false, error: 'Error guardando en base de datos' });
                }

                processedFiles.push({
                    filename: file.originalname,
                    datasetId: dataset.id,
                    sheets: sheetsData,
                    totalSheets: sheetsData.length,
                    totalRows: totalRows
                });

            } catch (error) {
                console.error(`Error procesando archivo ${file.originalname}:`, error);
                return res.status(500).json({ success: false, error: `Error procesando archivo ${file.originalname}` });
            }
        }

        res.json({ 
            success: true, 
            message: 'Archivos procesados y guardados correctamente',
            files: processedFiles
        });

    } catch (error) {
        console.error('Error en /api/excel/upload:', error);
        console.error('Stack trace:', error.stack);
        console.error('Headers recibidos:', req.headers);
        console.error('Files recibidos:', req.files?.length || 0);
        console.error('User ID:', getAuthenticatedUserId(req));
        res.status(500).json({ 
            success: false, 
            error: 'Error interno del servidor',
            details: error.message,
            stack: process.env.NODE_ENV === 'development' ? error.stack : undefined
        });
    }
});

// Función para extraer cuentas del Excel según el mapeo
async function extractAccountsFromExcel(conjunto, mappingData) {
    try {
        console.log('📊 Procesando hoja:', conjunto.nombre);
        
        // Obtener los datos completos del Excel
        const excelData = conjunto.data;
        if (!excelData || !excelData.sheets || excelData.sheets.length === 0) {
            console.error('❌ No hay datos de Excel disponibles');
            return [];
        }
        
        // Obtener la primera hoja (o la hoja principal)
        const firstSheet = excelData.sheets[0];
        const sheetData = firstSheet.data;
        
        if (!sheetData || sheetData.length === 0) {
            console.error('❌ La hoja de Excel está vacía');
            return [];
        }
        
        console.log('📋 Filas totales:', sheetData.length);
        
        const headers = sheetData[0] || [];
        const detectedMapping = detectColumnMapping(headers) || {};

        const parseIndex = (value) => {
            const num = parseInt(value, 10);
            return Number.isFinite(num) && num >= 0 ? num : -1;
        };

        // Convertir mapeo de strings a números con fallback a detección automática
        const mapping = {
            accountNumber: parseIndex(mappingData.accountNumber),
            accountName: parseIndex(mappingData.accountName),
            currentYear: parseIndex(mappingData.currentYear),
            previousYear: parseIndex(mappingData.previousYear),
            ls: parseIndex(mappingData.ls),
            currentYearDC: mappingData.currentYearDebitCredit || 'credit',
            previousYearDC: mappingData.previousYearDebitCredit || 'credit'
        };

        if (mapping.accountNumber < 0) mapping.accountNumber = detectedMapping.accountNumber ?? 0;
        if (mapping.accountName < 0) mapping.accountName = detectedMapping.accountName ?? 1;
        if (mapping.currentYear < 0) mapping.currentYear = detectedMapping.currentYear ?? 2;
        if (mapping.previousYear < 0) mapping.previousYear = detectedMapping.previousYear ?? 3;
        if (mapping.ls < 0) mapping.ls = detectedMapping.ls ?? 0; // Por defecto, primera columna como LS
        
        console.log('🗂️ Mapeo de columnas (con fallback):', mapping);
        
        // Determinar si la primera fila es encabezado o datos reales
        const toCleanString = (value) => {
            if (value === null || value === undefined) return '';
            return value.toString().trim();
        };

        const firstRow = sheetData[0] || [];
        const firstAccountCell = toCleanString(firstRow[mapping.accountNumber]);
        const firstNameCell = toCleanString(firstRow[mapping.accountName]);

        const accountCellHasLetters = /[a-zA-Z]/.test(firstAccountCell);
        const nameCellLooksHeader = /^(numero|número|cuenta|descripcion|descripción|nombre)/i.test(firstNameCell);
        const accountCellMissing = firstAccountCell === '';

        const shouldSkipFirstRow = accountCellMissing || accountCellHasLetters || nameCellLooksHeader;

        // Extraer cuentas (solo omitir la primera fila cuando realmente es encabezado)
        const accounts = [];
        const dataRows = shouldSkipFirstRow ? sheetData.slice(1) : sheetData;

        if (dataRows.length) {
            const sampleLs = extractLSValueFromRow(dataRows[0], mapping.ls);
            console.log('🔍 Primer LS detectado en dataRows[0]:', sampleLs);
        }
        
        dataRows.forEach((row, index) => {
            // Validar que la fila tenga datos suficientes
            if (!row || row.length <= Math.max(mapping.accountNumber, mapping.accountName)) {
                return;
            }
            
            const accountNumber = row[mapping.accountNumber];
            const accountName = row[mapping.accountName];
            const currentYearValue = row[mapping.currentYear] || 0;
            const previousYearValue = row[mapping.previousYear] || 0;
            const lsValue = extractLSValueFromRow(row, mapping.ls);
            
            // Validar que tenga número de cuenta y nombre
            if (!accountNumber || !accountName) {
                return;
            }
            
            // Crear objeto cuenta - Aplicar lógica de Caseware: convertir negativos a positivos
            const currentYearNum = parseFloat(currentYearValue) || 0;
            const previousYearNum = parseFloat(previousYearValue) || 0;
            
            // Logging para mostrar conversiones de negativos a positivos
            const currentYearConverted = Math.abs(currentYearNum);
            const previousYearConverted = Math.abs(previousYearNum);
            
            if (currentYearNum < 0 || previousYearNum < 0) {
                console.log(`🔄 Conversión Caseware - Cuenta: ${accountNumber}`);
                if (currentYearNum < 0) {
                    console.log(`   Current Year: ${currentYearNum} → ${currentYearConverted}`);
                }
                if (previousYearNum < 0) {
                    console.log(`   Previous Year: ${previousYearNum} → ${previousYearConverted}`);
                }
            }
            
            const account = {
                number: accountNumber.toString().trim(),
                name: accountName.toString().trim(),
                currentYear: currentYearConverted, // Valor absoluto
                previousYear: previousYearConverted, // Valor absoluto
                ls: lsValue.toString().trim(), // Campo LS
                // Guardar valores originales para referencia
                currentYearOriginal: currentYearNum,
                previousYearOriginal: previousYearNum
            };
            
            // Asignar valores según el tipo de débito/crédito
            if (mapping.currentYearDC === 'debit') {
                account.debit = account.currentYear;
                account.credit = 0;
            } else {
                account.credit = account.currentYear;
                account.debit = 0;
            }
            
            if (mapping.previousYearDC === 'debit') {
                account.previousYearDebit = account.previousYear;
                account.previousYearCredit = 0;
            } else {
                account.previousYearCredit = account.previousYear;
                account.previousYearDebit = 0;
            }
            
            accounts.push(account);
        });
        console.log('🧪 Ejemplo de LS extraídos (primeros 5):', accounts.slice(0, 5).map(a => a.ls));
        
        console.log('✅ Cuentas extraídas exitosamente:', accounts.length);
        return accounts;
        
    } catch (error) {
        console.error('❌ Error extrayendo cuentas del Excel:', error);
        return [];
    }
}

// Endpoint de health check
app.get('/api/health', (req, res) => {
    res.json({ status: 'OK', timestamp: new Date().toISOString() });
});

// Manejo de errores global
app.use((error, req, res, next) => {
    console.error('Error no manejado:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
});

// Cache en memoria para cuentas (válido por 15 minutos)
const accountsCache = new Map();

// Endpoint para obtener cuentas no asignadas
app.get('/api/accounts/unassigned', async (req, res) => {
    try {
        const userId = getAuthenticatedUserId(req);
        const entityId = req.headers['entity-id'] || req.query.entity_id || null;
        const commitmentId = req.headers['commitment-id'] || req.query.commitment_id || null;
        const cacheKey = `accounts_${userId}_${entityId || 'none'}_${commitmentId || 'none'}`;
        const now = Date.now();
        const cacheTimeout = 15 * 60 * 1000; // 15 minutos
        
        console.log('🌐 /api/accounts/unassigned contexto:', {
            userId,
            entityId,
            commitmentId,
            cacheKey
        });
        
        // Verificar cache en memoria primero
        if (accountsCache.has(cacheKey)) {
            const cached = accountsCache.get(cacheKey);
            if (now - cached.timestamp < cacheTimeout) {
                console.log('📦 Sirviendo cuentas desde cache en memoria (edad:', Math.round((now - cached.timestamp)/60000), 'minutos)');
                return res.json({
                    success: true,
                    data: cached.data,
                    cached: true
                });
            } else {
                // Cache expirado, eliminar
                accountsCache.delete(cacheKey);
            }
        }
        
        console.log('🌐 Generando cuentas desde base de datos (sin cache)');

        // Si no hay contexto (entity_id o commitment_id), devolver array vacío
        // para evitar mezclar datos de diferentes entidades
        if (!entityId && !commitmentId) {
            console.log('⚠️ No hay contexto (entity_id o commitment_id), devolviendo array vacío');
            return res.json({
                success: true,
                data: [],
                cached: false,
                message: 'No hay contexto de entidad/compromiso'
            });
        }

        // Filtrar cuentas directamente por entity_id y commitment_id si están disponibles
        let cuentasQuery = supabase
            .from('cuentas_contables')
            .select('*');

        if (entityId) {
            cuentasQuery = cuentasQuery.eq('entity_id', entityId);
            console.log('🔍 Filtrando cuentas por entity_id:', entityId);
        }
        if (commitmentId) {
            cuentasQuery = cuentasQuery.eq('commitment_id', commitmentId);
            console.log('🔍 Filtrando cuentas por commitment_id:', commitmentId);
        }

        // Supabase/PostgREST limita cada respuesta a ~1000 filas (max-rows);
        // paginar con .range() para no perder cuentas en conjuntos grandes
        const PAGE_SIZE = 1000;
        const orderedQuery = cuentasQuery.order('created_at');
        let dbAccounts = [];
        let dbError = null;
        for (let from = 0; ; from += PAGE_SIZE) {
            const { data: page, error: pageError } = await orderedQuery.range(from, from + PAGE_SIZE - 1);
            if (pageError) {
                dbError = pageError;
                break;
            }
            dbAccounts = dbAccounts.concat(page || []);
            if (!page || page.length < PAGE_SIZE) break;
        }

        if (dbError) {
            console.error('Error obteniendo cuentas de la base de datos:', dbError);
            console.error('Detalles del error:', JSON.stringify(dbError, null, 2));
            return res.status(500).json({
                success: false,
                error: 'Error obteniendo cuentas desde la base de datos',
                details: dbError
            });
        }
        
        console.log(`🔍 Encontradas ${dbAccounts.length} cuentas en la base de datos`);
        console.log('🔍 dbAccounts es array:', Array.isArray(dbAccounts));
        console.log('🔍 Primera cuenta (si existe):', dbAccounts?.[0]);
        console.log('🔍 Todas las cuentas:', dbAccounts);
        
        // Deduplicar cuentas por número de cuenta para evitar duplicados.
        // Soporta cuentas manuales antiguas/nuevas que pueden venir en numero_cuenta o code.
        const uniqueAccounts = new Map();
        dbAccounts.forEach(account => {
            const accountNumber = (account.numero_cuenta || account.code || '').toString().trim();
            if (accountNumber && !uniqueAccounts.has(accountNumber)) {
                uniqueAccounts.set(accountNumber, account);
            }
        });
        
        console.log(`Cuentas únicas después de deduplicación: ${uniqueAccounts.size}`);
        
        // Transformar las cuentas de la base de datos al formato que espera el frontend
        const accounts = Array.from(uniqueAccounts.values()).map(account => {
            const meta = parseAccountMeta(account.meta);
            const key = (account.numero_cuenta || account.code || '').toString().trim();

            let lsVal = extractLSValue({ ...account, meta });
            if (!lsVal && meta && meta.ls) {
                lsVal = meta.ls;
            }

            // 1) Intentar usar los valores originales del Excel guardados en meta
            // 2) Si no existen, usar saldo
            // 3) Si tampoco hay saldo, usar débito - crédito como último recurso
            const originalCurrent = typeof meta.currentYearOriginal === 'number' && !Number.isNaN(meta.currentYearOriginal)
                ? meta.currentYearOriginal
                : null;

            const originalPrevious = typeof meta.previousYearOriginal === 'number' && !Number.isNaN(meta.previousYearOriginal)
                ? meta.previousYearOriginal
                : null;

            const hasSaldo = typeof account.saldo === 'number' && !Number.isNaN(account.saldo);
            const fallbackCurrent = hasSaldo
                ? account.saldo
                : (typeof account.current_year_value === 'number' && !Number.isNaN(account.current_year_value))
                    ? account.current_year_value
                    : (typeof account.value === 'number' && !Number.isNaN(account.value))
                        ? account.value
                        : (account.debito_actual - account.credito_actual);

            const fallbackPrevious = (typeof account.previous_year_value === 'number' && !Number.isNaN(account.previous_year_value))
                ? account.previous_year_value
                : (account.debito_anterior - account.credito_anterior);

            const signedCurrentValue = originalCurrent !== null ? originalCurrent : fallbackCurrent;
            const signedPreviousValue = originalPrevious !== null ? originalPrevious : fallbackPrevious;

            const resolvedCode = account.numero_cuenta || account.code || '';
            const resolvedName = account.nombre_cuenta || account.name || '';

            // Debug logging para verificar los valores que se envían al frontend
            console.log(`🔍 Debug cuenta ${resolvedCode}:`);
            console.log(`   currentYearOriginal (meta):`, meta.currentYearOriginal);
            console.log(`   previousYearOriginal (meta):`, meta.previousYearOriginal);
            console.log(`   Saldo (DB): ${account.saldo}`);
            console.log(`   Debito actual: ${account.debito_actual}, Credito actual: ${account.credito_actual}`);
            console.log(`   Valor final usado (current): ${signedCurrentValue}`);

            return {
                id: account.id, // <- UUID real de la base de datos
                code: resolvedCode,
                name: resolvedName,
                value: signedCurrentValue,
                current_year_value: signedCurrentValue,
                previous_year_value: signedPreviousValue,
                debit: account.debito_actual,
                credit: account.credito_actual,
                conjunto_id: account.conjunto_id,
                meta,
                ls: lsVal
            };
        });

        console.log('🔎 Ejemplo LS devueltos (primeros 5):', accounts.slice(0, 5).map(a => a.ls));

        // Guardar en cache en memoria
        accountsCache.set(cacheKey, {
            data: accounts,
            timestamp: now
        });
        
        console.log('💾 Cuentas guardadas en cache en memoria para usuario:', userId);

        res.json({ 
            success: true, 
            data: accounts,
            cached: false
        });
        
    } catch (error) {
        console.error('Error en /api/accounts/unassigned:', error);
        res.status(500).json({ 
            success: false, 
            error: 'Error interno del servidor: ' + error.message 
        });
    }
});

// Endpoint para limpiar cache de cuentas (útil para desarrollo)
app.post('/api/accounts/clear-cache', async (req, res) => {
    try {
        const userId = getAuthenticatedUserId(req);
        const entityId = req.headers['entity-id'] || req.body?.entity_id || null;
        const commitmentId = req.headers['commitment-id'] || req.body?.commitment_id || null;
        const cacheKey = `accounts_${userId}_${entityId || 'none'}_${commitmentId || 'none'}`;
        
        if (accountsCache.has(cacheKey)) {
            accountsCache.delete(cacheKey);
            console.log('🗑️ Cache de cuentas eliminado para usuario y contexto:', { userId, entityId, commitmentId });
        }
        
        res.json({ 
            success: true, 
            message: 'Cache eliminado exitosamente' 
        });
        
    } catch (error) {
        console.error('Error limpiando cache:', error);
        res.status(500).json({ 
            success: false, 
            error: 'Error interno del servidor: ' + error.message 
        });
    }
});

// ============================================
// ENDPOINTS PARA ACCOUNT ASSIGNMENTS
// ============================================

// Guardar asignación de cuenta
app.post('/api/assignments/save', async (req, res) => {
    try {
        console.log('=== INICIO GUARDAR ASIGNACIÓN ===');
        console.log('Headers:', req.headers);

        const {
            datasetId,
            accountId,
            groupContentId,
            parentAccountId,
            position,
            meta
        } = req.body;

        const entityId = req.headers['entity-id'] || req.body.entity_id || null;
        const commitmentId = req.headers['commitment-id'] || req.body.commitment_id || null;
        
        console.log('Parsed data:', {
            datasetId,
            accountId,
            groupContentId,
            parentAccountId,
            position,
            meta,
            entityId,
            commitmentId
        });
        
        const userId = req.user.id; // identidad verificada por authenticateToken (no la cabecera user-id)
        console.log('User ID from header:', userId);
        
        if (!userId || !datasetId || !accountId || !groupContentId) {
            console.error('Faltan datos requeridos:', { datasetId, accountId, groupContentId });
            return res.status(400).json({ 
                success: false, 
                error: 'Faltan datos requeridos: datasetId, accountId, groupContentId' 
            });
        }
        
        // Manejar datasetId de prueba
        let realDatasetId = datasetId;
        if (datasetId === 'test-dataset-id') {
            realDatasetId = '00000000-0000-0000-0000-000000000001';
            console.log('Usando datasetId de prueba:', realDatasetId);
        }

        // Función para validar y generar UUIDs
        const generateUUID = () => {
            // Generar un UUID v4 válido
            return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
                const r = Math.random() * 16 | 0;
                const v = c == 'x' ? r : (r & 0x3 | 0x8);
                return v.toString(16);
            });
        };
        
        const ensureUUID = (id) => {
            if (!id) return generateUUID();
            
            // Si ya parece un UUID válido (formato xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx)
            const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
            if (uuidRegex.test(id.toString())) {
                return id.toString();
            }
            
            // Para IDs de prueba o no UUIDs, generar uno nuevo
            console.log('Generando UUID para ID no válido:', id);
            return generateUUID();
        };
        
        // Asegurar que los IDs que deben ser UUIDs lo sean
        let realAccountId = ensureUUID(accountId);
        let realUserId = ensureUUID(userId);
        // group_content_id y parent_account_id son texto, no UUIDs
        let realGroupContentId = groupContentId || '';
        let realParentAccountId = parentAccountId || null;
        
        console.log('IDs procesados:', {
            original: { accountId, userId, groupContentId, parentAccountId },
            uuids: { realAccountId, realUserId, realGroupContentId, realParentAccountId }
        });

        // Verificar si la cuenta existe en cuentas_contables, si no, crearla
        const accountCode = meta?.code || accountId;
        const accountName = meta?.name || `Cuenta ${accountCode}`;
        
        console.log('Verificando si la cuenta existe en cuentas_contables:', accountCode);
        
        // Buscar cuenta por código DENTRO del mismo dataset (el código se repite
        // entre datasets; sin este filtro .single() puede devolver la cuenta de
        // otro dataset o fallar con múltiples filas)
        const { data: existingAccounts, error: searchError } = await supabase
            .from('cuentas_contables')
            .select('id, numero_cuenta, nombre_cuenta')
            .eq('numero_cuenta', accountCode)
            .eq('conjunto_id', realDatasetId)
            .order('created_at', { ascending: false })
            .limit(1);

        const existingAccount = Array.isArray(existingAccounts) && existingAccounts.length
            ? existingAccounts[0]
            : null;
            
        if (searchError && searchError.code !== 'PGRST116') {
            console.error('Error buscando cuenta:', searchError);
        }
        
        let finalAccountId = realAccountId;
        
        if (!existingAccount) {
            console.log('Cuenta no encontrada, creando nueva cuenta en cuentas_contables...');
            
            // Crear la cuenta en cuentas_contables
            const { data: newAccount, error: createError } = await supabase
                .from('cuentas_contables')
                .insert({
                    id: realAccountId,
                    conjunto_id: realDatasetId,
                    numero_cuenta: accountCode,
                    nombre_cuenta: accountName,
                    debito_actual: meta?.value ? (meta.value > 0 ? meta.value : 0) : 0,
                    credito_actual: meta?.value ? (meta.value < 0 ? Math.abs(meta.value) : 0) : 0,
                    debito_anterior: meta?.prevValue ? (meta.prevValue > 0 ? meta.prevValue : 0) : 0,
                    credito_anterior: meta?.prevValue ? (meta.prevValue < 0 ? Math.abs(meta.prevValue) : 0) : 0,
                    grupo_financiero: 'General',
                    fecha_clasificacion: new Date().toISOString(),
                    clasificado: false,
                    nivel_cuenta: 1,
                    cuenta_padre_id: null,
                    created_at: new Date().toISOString(),
                    updated_at: new Date().toISOString(),
                    entity_id: entityId || null,
                    commitment_id: commitmentId || null,
                    meta: meta || {}
                })
                .select()
                .single();
                
            if (createError) {
                console.error('Error creando cuenta:', createError);
                return res.status(500).json({ 
                    success: false, 
                    error: `Error creando cuenta: ${createError.message}` 
                });
            }
            
            console.log('Cuenta creada exitosamente:', newAccount);
            finalAccountId = newAccount.id;
        } else {
            console.log('Cuenta existente encontrada:', existingAccount);
            finalAccountId = existingAccount.id;
        }
        
        console.log('Intentando insertar en account_assignments...');
        const insertData = {
            dataset_id: realDatasetId,
            account_id: finalAccountId,
            group_content_id: realGroupContentId,
            parent_account_id: realParentAccountId,
            position: position || 0,
            user_id: realUserId,
            meta: meta || {},
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            entity_id: entityId || null,
            commitment_id: commitmentId || null
        };
        
        console.log('Datos a insertar:', insertData);

        const { data, error } = await supabase
            .from('account_assignments')
            .insert(insertData)
            .select()
            .single();

        console.log('Supabase response:', { data, error });

        if (error) {
            console.error('Error guardando asignación:', error);
            return res.status(500).json({ 
                success: false, 
                error: error.message 
            });
        }

        console.log('Assignment saved successfully:', data);
        
        // Marcar la cuenta como clasificada en cuentas_contables
        const { error: updateError } = await supabase
            .from('cuentas_contables')
            .update({ 
                clasificado: true,
                updated_at: new Date().toISOString()
            })
            .eq('id', finalAccountId);
            
        if (updateError) {
            console.warn('Error marcando cuenta como clasificada:', updateError);
        } else {
            console.log('Cuenta marcada como clasificada exitosamente');
        }
        
        res.json({
            success: true,
            assignment: data
        });

    } catch (error) {
        console.error('Error en endpoint de asignaciones:', error);
        res.status(500).json({
            success: false,
            error: 'Error guardando asignación'
        });
    }
});

// Guardar asignaciones en lote (auto-asignación masiva por LS)
// Escribe las mismas filas que /api/assignments/save pero en pocas consultas,
// evitando miles de requests concurrentes que saturan el servidor
app.post('/api/assignments/batch-save', async (req, res) => {
    try {
        const { datasetId, assignments } = req.body;
        const userId = req.user.id; // identidad verificada por authenticateToken (no la cabecera user-id)
        const entityId = req.headers['entity-id'] || req.body.entity_id || null;
        const commitmentId = req.headers['commitment-id'] || req.body.commitment_id || null;

        if (!userId || !datasetId || !Array.isArray(assignments) || assignments.length === 0) {
            return res.status(400).json({
                success: false,
                error: 'Faltan datos requeridos: datasetId, assignments (array no vacío), user-id'
            });
        }

        let realDatasetId = datasetId;
        if (datasetId === 'test-dataset-id') {
            realDatasetId = '00000000-0000-0000-0000-000000000001';
        }

        const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        const realUserId = uuidRegex.test(String(userId)) ? userId : null;
        if (!realUserId) {
            return res.status(401).json({ success: false, error: 'No se pudo verificar la identidad del usuario' });
        }

        const PAGE_SIZE = 1000;
        const CHUNK = 500;

        // 1. Resolver código de cuenta -> UUID consultando las cuentas del dataset una sola vez
        const codeToId = new Map();
        for (let from = 0; ; from += PAGE_SIZE) {
            const { data: page, error: pageError } = await supabase
                .from('cuentas_contables')
                .select('id, numero_cuenta')
                .eq('conjunto_id', realDatasetId)
                .range(from, from + PAGE_SIZE - 1);

            if (pageError) {
                console.error('Error consultando cuentas del dataset:', pageError);
                return res.status(500).json({ success: false, error: pageError.message });
            }

            (page || []).forEach(acc => {
                const code = String(acc.numero_cuenta || '').trim();
                if (code && !codeToId.has(code)) codeToId.set(code, acc.id);
            });

            if (!page || page.length < PAGE_SIZE) break;
        }

        // 2. Crear en lote las cuentas cuyo código no existe en el dataset
        const missing = assignments.filter(a => a.code && !codeToId.has(String(a.code).trim()));
        const toCreate = [];
        const seen = new Set();
        for (const a of missing) {
            const code = String(a.code).trim();
            if (seen.has(code)) continue;
            seen.add(code);
            toCreate.push({
                conjunto_id: realDatasetId,
                numero_cuenta: code,
                nombre_cuenta: a.name || `Cuenta ${code}`,
                debito_actual: a.value > 0 ? a.value : 0,
                credito_actual: a.value < 0 ? Math.abs(a.value) : 0,
                debito_anterior: a.prevValue > 0 ? a.prevValue : 0,
                credito_anterior: a.prevValue < 0 ? Math.abs(a.prevValue) : 0,
                grupo_financiero: 'General',
                fecha_clasificacion: new Date().toISOString(),
                clasificado: false,
                nivel_cuenta: 1,
                cuenta_padre_id: null,
                entity_id: entityId || null,
                commitment_id: commitmentId || null,
                meta: { ls: a.ls || '', accountKey: code },
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString()
            });
        }

        for (let i = 0; i < toCreate.length; i += CHUNK) {
            const { data: created, error: createError } = await supabase
                .from('cuentas_contables')
                .insert(toCreate.slice(i, i + CHUNK))
                .select('id, numero_cuenta');

            if (createError) {
                console.error('Error creando cuentas en lote:', createError);
                return res.status(500).json({ success: false, error: `Error creando cuentas: ${createError.message}` });
            }
            (created || []).forEach(acc => codeToId.set(String(acc.numero_cuenta).trim(), acc.id));
        }

        // 3. Armar filas de asignación solo para códigos resueltos
        const now = new Date().toISOString();
        const rows = [];
        const unresolved = [];
        assignments.forEach((a, index) => {
            const code = String(a.code || '').trim();
            const accountId = codeToId.get(code);
            if (!accountId) {
                unresolved.push(code);
                return;
            }
            rows.push({
                dataset_id: realDatasetId,
                account_id: accountId,
                group_content_id: a.groupContentId || '',
                parent_account_id: a.parentAccountId || null,
                position: typeof a.position === 'number' ? a.position : index,
                user_id: realUserId,
                entity_id: entityId || null,
                commitment_id: commitmentId || null,
                meta: {
                    accountKey: code,
                    code,
                    name: a.name || '',
                    ls: a.ls || '',
                    value: a.value || 0,
                    prevValue: a.prevValue || 0
                },
                created_at: now,
                updated_at: now
            });
        });

        // 4. Eliminar asignaciones previas de esas cuentas en el dataset (reintento idempotente)
        const accountIds = [...new Set(rows.map(r => r.account_id))];
        for (let i = 0; i < accountIds.length; i += CHUNK) {
            const { error: delError } = await supabase
                .from('account_assignments')
                .delete()
                .eq('dataset_id', realDatasetId)
                .in('account_id', accountIds.slice(i, i + CHUNK));
            if (delError) {
                console.error('Error limpiando asignaciones previas:', delError);
                return res.status(500).json({ success: false, error: delError.message });
            }
        }

        // 5. Insertar asignaciones en lotes
        let saved = 0;
        for (let i = 0; i < rows.length; i += CHUNK) {
            const { data: inserted, error: insertError } = await supabase
                .from('account_assignments')
                .insert(rows.slice(i, i + CHUNK))
                .select('id');
            if (insertError) {
                console.error('Error insertando asignaciones en lote:', insertError);
                return res.status(500).json({ success: false, error: insertError.message, saved });
            }
            saved += inserted?.length || 0;
        }

        // 6. Marcar cuentas como clasificadas en lotes
        for (let i = 0; i < accountIds.length; i += CHUNK) {
            const { error: updError } = await supabase
                .from('cuentas_contables')
                .update({ clasificado: true, updated_at: now })
                .in('id', accountIds.slice(i, i + CHUNK));
            if (updError) console.warn('Error marcando cuentas como clasificadas:', updError);
        }

        console.log(`✅ Batch-save: ${saved} asignaciones, ${toCreate.length} cuentas creadas, ${unresolved.length} sin resolver`);
        res.json({
            success: true,
            saved,
            accountsCreated: toCreate.length,
            unresolved
        });

    } catch (error) {
        console.error('Error en batch-save de asignaciones:', error);
        res.status(500).json({ success: false, error: 'Error guardando asignaciones en lote' });
    }
});

// Guardar nombres personalizados de grupos
app.post('/api/group-names/save', requireRoles(['admin','administrador','programador','socio','auditor','auditor_senior'], 'GROUP_NAMES_DENIED', 'Acceso denegado.'), async (req, res) => {
    try {
        const { datasetId, groupNames } = req.body;
        const userId = req.user.id; // identidad verificada por authenticateToken (no la cabecera user-id)
        
        console.log('Guardando nombres personalizados de grupos:', { datasetId, groupNames, userId });
        
        // Validar datos
        if (!datasetId || !groupNames || !Array.isArray(groupNames)) {
            return res.status(400).json({
                success: false,
                error: 'Datos inválidos'
            });
        }
        
        // Obtener IDs reales
        const realDatasetId = await getRealDatasetId(datasetId);
        const realUserId = await getRealUserId(userId);
        
        if (!realDatasetId || !realUserId) {
            return res.status(400).json({
                success: false,
                error: 'Dataset o usuario no válido'
            });
        }
        
        // Eliminar nombres anteriores del mismo dataset
        await supabase
            .from('account_assignments')
            .delete()
            .eq('dataset_id', realDatasetId)
            .in('meta->>type', ['group_name', 'subgroup_name']);
        
        // Insertar nuevos nombres
        const insertData = groupNames.map(groupName => ({
            dataset_id: realDatasetId,
            account_id: null,  // No aplica para nombres de grupos
            group_content_id: groupName.id,
            parent_account_id: groupName.parentId || null,
            position: 0,
            user_id: realUserId,
            meta: {
                type: groupName.parentId ? 'subgroup_name' : 'group_name',
                custom_name: groupName.name,
                original_name: groupName.originalName || ''
            }
        }));
        
        if (insertData.length > 0) {
            const { data, error } = await supabase
                .from('account_assignments')
                .insert(insertData)
                .select();
            
            if (error) {
                console.error('Error guardando nombres de grupos:', error);
                return res.status(500).json({
                    success: false,
                    error: error.message
                });
            }
            
            console.log('Nombres de grupos guardados:', data);
        }
        
        res.json({
            success: true,
            message: `${groupNames.length} nombres de grupos guardados exitosamente`
        });
        
    } catch (error) {
        console.error('Error guardando nombres de grupos:', error);
        res.status(500).json({
            success: false,
            error: 'Error guardando nombres de grupos'
        });
    }
});

// Obtener nombres personalizados de grupos
app.get('/api/group-names/:datasetId', requireRoles(['admin','administrador','programador','socio','auditor','auditor_senior','cliente'], 'GROUP_NAMES_DENIED', 'Acceso denegado.'), async (req, res) => {
    try {
        const { datasetId } = req.params;
        const userId = req.user.id; // identidad verificada por authenticateToken (no la cabecera user-id)
        
        console.log('Obteniendo nombres personalizados de grupos:', { datasetId, userId });
        
        // Obtener IDs reales
        const realDatasetId = await getRealDatasetId(datasetId);
        const realUserId = await getRealUserId(userId);
        
        if (!realDatasetId || !realUserId) {
            return res.status(400).json({
                success: false,
                error: 'Dataset o usuario no válido'
            });
        }
        
        // Obtener nombres personalizados
        const { data, error } = await supabase
            .from('account_assignments')
            .select('*')
            .eq('dataset_id', realDatasetId)
            .in('meta->>type', ['group_name', 'subgroup_name']);
        
        if (error) {
            console.error('Error obteniendo nombres de grupos:', error);
            return res.status(500).json({
                success: false,
                error: error.message
            });
        }
        
        const groupNames = data.map(item => ({
            id: item.group_content_id,
            name: item.meta.custom_name,
            originalName: item.meta.original_name,
            type: item.meta.type,
            parentId: item.parent_account_id
        }));
        
        console.log('Nombres de grupos obtenidos:', groupNames);
        
        res.json({
            success: true,
            groupNames: groupNames
        });
        
    } catch (error) {
        console.error('Error obteniendo nombres de grupos:', error);
        res.status(500).json({
            success: false,
            error: 'Error obteniendo nombres de grupos'
        });
    }
});

// Obtener asignaciones de un dataset
app.get('/api/assignments/:datasetId', async (req, res) => {
    try {
        const { datasetId } = req.params;
        const userId = req.user.id; // identidad verificada por authenticateToken (no la cabecera user-id)
        const { entity_id, commitment_id } = req.query;
        
        console.log('🔍🔍🔍 DIAGNÓSTICO COMPLETO getAssignments:');
        console.log('  datasetId:', datasetId);
        console.log('  userId:', userId);
        console.log('  entity_id:', entity_id);
        console.log('  commitment_id:', commitment_id);
        
        if (!userId) {
            console.error('❌ ERROR: userId es null/undefined');
            return res.status(400).json({ 
                success: false, 
                error: 'userId es requerido' 
            });
        }
        
        if (!datasetId) {
            console.error('❌ ERROR: datasetId es null/undefined');
            return res.status(400).json({ 
                success: false, 
                error: 'datasetId es requerido' 
            });
        }
        
        // Construir query base
        let query = supabase
            .from('account_assignments')
            .select(`
                *,
                cuentas_contables(id, numero_cuenta, nombre_cuenta),
                users(id, email)
            `)
            .eq('dataset_id', datasetId);

        if (entity_id) {
            query = query.eq('entity_id', entity_id);
        }

        if (Object.prototype.hasOwnProperty.call(req.query, 'commitment_id')) {
            if (commitment_id === '' || commitment_id === 'null' || commitment_id === null) {
                query = query.is('commitment_id', null);
            } else if (commitment_id) {
                query = query.eq('commitment_id', commitment_id);
            }
        }

        const orderedQuery = query.order('position');

        // Supabase/PostgREST limita cada respuesta a ~1000 filas (max-rows);
        // paginar con .range() para no perder asignaciones en datasets grandes
        const PAGE_SIZE = 1000;
        let data = [];
        let error = null;
        for (let from = 0; ; from += PAGE_SIZE) {
            const { data: page, error: pageError } = await orderedQuery.range(from, from + PAGE_SIZE - 1);
            if (pageError) {
                error = pageError;
                break;
            }
            data = data.concat(page || []);
            if (!page || page.length < PAGE_SIZE) break;
        }

        console.log('🔍 Asignaciones filtradas:', {
            datasetId,
            entity_id,
            commitment_id,
            filteredCount: data?.length || 0,
            hasError: !!error,
            error: error?.message,
            firstFiltered: data?.[0],
            sampleData: data?.slice(0, 3)
        });

        if (error) {
            console.error('❌ Error en consulta de asignaciones:', error);
            throw error;
        }

        console.log('✅ Retornando', data?.length || 0, 'asignaciones');
        res.json({ 
            success: true, 
            assignments: data || [] 
        });

    } catch (error) {
        console.error('❌ Error obteniendo asignaciones:', error);
        console.error('❌ Stack trace:', error.stack);
        res.status(500).json({ 
            success: false, 
            error: 'Error obteniendo asignaciones',
            details: error.message
        });
    }
});

// Eliminar asignación (ESCRITURA DESTRUCTIVA: SOLO ADMINISTRADORES)
app.delete('/api/assignments/:assignmentId', requireDestructive, async (req, res) => {
    try {
        const { assignmentId } = req.params;
        const userId = getAuthenticatedUserId(req); // identidad verificada por authenticateToken
        
        const { error } = await supabase
            .from('account_assignments')
            .delete()
            .eq('id', assignmentId)

        if (error) throw error;

        res.json({ 
            success: true, 
            message: 'Asignación eliminada' 
        });

    } catch (error) {
        console.error('Error eliminando asignación:', error);
        res.status(500).json({ 
            success: false, 
            error: 'Error eliminando asignación' 
        });
    }
});

// ============================================
// ENDPOINTS PARA AJUSTES FINANCIEROS
// ============================================

// Guardar ajuste financiero
app.post('/api/adjustments/save', async (req, res) => {
    try {
        const { 
            id,
            datasetId, 
            accountId, 
            assignmentId, 
            adjustmentType, 
            moneda, 
            monto, 
            descripcion, 
            htmlContenido, 
            adjuntos,
            meta
        } = req.body;
        
        const userId = req.user.id; // identidad verificada por authenticateToken (no la cabecera user-id)
        
        // Prevenir cacheo para asegurar respuestas frescas
        res.set({
            'Cache-Control': 'no-store, no-cache, must-revalidate, private',
            'Pragma': 'no-cache',
            'Expires': '0'
        });
        
        console.log('🔍 DEBUG saveFinancialAdjustment - REQUEST BODY:', req.body);
        console.log('🔍 DEBUG saveFinancialAdjustment - HEADERS:', req.headers);
        console.log('🔍 DEBUG saveFinancialAdjustment:', { 
            id, 
            datasetId, 
            userId, 
            adjustmentType, 
            moneda, 
            monto,
            descripcion,
            htmlContenido,
            adjuntos,
            meta
        });
        
        if (!userId || !datasetId || !monto) {
            console.log('❌ ERROR: Faltan datos requeridos - userId:', !!userId, 'datasetId:', !!datasetId, 'monto:', !!monto);
            return res.status(400).json({ 
                success: false, 
                error: 'Faltan datos requeridos' 
            });
        }

        const payload = {
            dataset_id: datasetId,
            account_id: accountId || null,
            assignment_id: assignmentId || null,
            adjustment_type: adjustmentType || 'manual',
            moneda: moneda || 'GTQ',
            monto: monto,
            descripcion: descripcion || null,
            html_contenido: htmlContenido || null,
            adjuntos: adjuntos || null,
            meta: meta || {},
            updated_at: new Date().toISOString()
        };

        console.log('🔍 DEBUG saveFinancialAdjustment - PAYLOAD CONSTRUIDO:', payload);

        let data, error;

        if (id) {
            console.log('🔍 DEBUG saveFinancialAdjustment - MODO ACTUALIZACIÓN - ID:', id);
            ({ data, error } = await supabase
                .from('ajustes_financieros')
                .update(payload)
                .eq('id', id)
                .eq('dataset_id', datasetId)
                .select()
                .single());
        } else {
            console.log('🔍 DEBUG saveFinancialAdjustment - MODO CREACIÓN - Nuevo registro');
            ({ data, error } = await supabase
                .from('ajustes_financieros')
                .insert({
                    ...payload,
                    created_by: userId
                })
                .select()
                .single());
        }
        
        console.log('🔍 DEBUG saveFinancialAdjustment - RESULTADO BD:', { data, error });
        
        if (error) {
            console.error('❌ ERROR EN BASE DE DATOS:', error);
            throw error;
        }

        if (error) throw error;

        res.json({ 
            success: true, 
            adjustment: data 
        });

    } catch (error) {
        console.error('Error guardando ajuste:', error);
        res.status(500).json({ 
            success: false, 
            error: 'Error guardando ajuste' 
        });
    }
});

// Obtener ajustes de un dataset
app.get('/api/adjustments/:datasetId', async (req, res) => {
    try {
        const { datasetId } = req.params;
        const userId = req.user.id; // identidad verificada por authenticateToken (no la cabecera user-id)
        
        // Prevenir cacheo para asegurar datos frescos
        res.set({
            'Cache-Control': 'no-store, no-cache, must-revalidate, private',
            'Pragma': 'no-cache',
            'Expires': '0'
        });
        
        const { data, error } = await supabase
            .from('ajustes_financieros')
            .select(`
                *,
                cuentas_contables(id, numero_cuenta, nombre_cuenta),
                users(id, email)
            `)
            .eq('dataset_id', datasetId)
            .order('created_at', { ascending: false });

        if (error) throw error;

        res.json({ 
            success: true, 
            adjustments: data || [] 
        });

    } catch (error) {
        console.error('Error obteniendo ajustes:', error);
        res.status(500).json({ 
            success: false, 
            error: 'Error obteniendo ajustes' 
        });
    }
});

// Eliminar ajuste financiero (ESCRITURA DESTRUCTIVA: SOLO ADMINISTRADORES)
app.delete('/api/adjustments/:adjustmentId', requireDestructive, async (req, res) => {
    try {
        const { adjustmentId } = req.params;
        const userId = getAuthenticatedUserId(req); // identidad verificada por authenticateToken
        
        if (!userId) {
            return res.status(400).json({ 
                success: false, 
                error: 'User ID is required' 
            });
        }
        
        // Primero verificar que el ajuste exista y obtener su dataset
        const { data: adjustment, error: fetchError } = await supabase
            .from('ajustes_financieros')
            .select('*')
            .eq('id', adjustmentId)
            .single();
            
        if (fetchError) {
            if (fetchError.code === 'PGRST116') {
                return res.status(404).json({ 
                    success: false, 
                    error: 'Adjustment not found' 
                });
            }
            throw fetchError;
        }
        
        if (!adjustment) {
            return res.status(404).json({ 
                success: false, 
                error: 'Adjustment not found' 
            });
        }

        // Verificar que el dataset exista
        const { data: dataset, error: datasetError } = await supabase
            .from('conjuntos_datos')
            .select('id')
            .eq('id', adjustment.dataset_id)
            .single();
            
        if (datasetError || !dataset) {
            return res.status(404).json({ 
                success: false, 
                error: 'Dataset not found' 
            });
        }
        
        // Eliminar el ajuste
        const { error: deleteError } = await supabase
            .from('ajustes_financieros')
            .delete()
            .eq('id', adjustmentId);
            
        if (deleteError) throw deleteError;
        
        console.log(`✅ Ajuste ${adjustmentId} eliminado por usuario ${userId}`);
        
        res.json({ 
            success: true, 
            message: 'Adjustment deleted successfully' 
        });

    } catch (error) {
        console.error('Error eliminando ajuste:', error);
        res.status(500).json({ 
            success: false, 
            error: 'Error deleting adjustment' 
        });
    }
});

// ============================================
// ENDPOINTS PARA OBSERVACIONES (PENDIENTES)
// ============================================

// Guardar observación
app.post('/api/observations', async (req, res) => {
    try {
        const { 
            formId, 
            classification, 
            description, 
            status = 'pendiente',
            userId,
            userEmail,
            entityId = null,
            commitmentId = null
        } = req.body;
        
        if (!formId || !classification || !description || !userId) {
            return res.status(400).json({ 
                success: false, 
                error: 'Faltan datos requeridos' 
            });
        }

        const { data, error } = await supabase
            .from('observaciones')
            .insert({
                form_id: formId,
                classification: classification,
                description: description,
                status: status,
                user_id: userId,
                user_email: userEmail,
                entity_id: entityId,
                commitment_id: commitmentId,
                created_at: new Date().toISOString()
            })
            .select()
            .single();

        if (error) throw error;

        res.json({ 
            success: true, 
            observation: data 
        });

    } catch (error) {
        console.error('Error guardando observación:', error);
        res.status(500).json({ 
            success: false, 
            error: 'Error guardando observación' 
        });
    }
});

// Obtener observaciones de un usuario (con filtro opcional por contexto)
app.get('/api/observations/:userId', async (req, res) => {
    try {
        const { userId } = req.params;
        const { entity_id: entityId, commitment_id: commitmentId } = req.query;
        
        let query = supabase
            .from('observaciones')
            .select('*')
            .order('created_at', { ascending: false });

        const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
        const hasValidEntity = entityId && uuidRegex.test(entityId);

        if (hasValidEntity) {
            // Vista compartida: observaciones de TODOS los usuarios de esa entidad/compromiso
            query = query.eq('entity_id', entityId);

            // Diferenciar entre "no viene el parámetro" y "viene pero vacío" para permitir filtrar por nulos
            if (Object.prototype.hasOwnProperty.call(req.query, 'commitment_id')) {
                if (commitmentId) {
                    query = query.eq('commitment_id', commitmentId);
                } else {
                    query = query.is('commitment_id', null);
                }
            }
        } else {
            // Sin contexto de entidad: solo las observaciones del propio usuario
            if (entityId) {
                console.log('⚠️ entityId no es un UUID válido, usando filtro por usuario:', entityId);
            }
            query = query.eq('user_id', userId);
        }

        const { data, error } = await query;

        if (error) throw error;

        let observations = data || [];

        try {
            // Enriquecer observaciones con título de subdocumento cuando
            // form_id corresponde al ID de un documento (sumaria, hoja de trabajo, etc.)
            const docIds = [...new Set(
                observations
                    .map(obs => obs.form_id)
                    .filter(id => id && !isNaN(Number(id)))
            )];

            if (docIds.length > 0) {
                const { data: docs, error: docsError } = await supabase
                    .from('subdocumentos')
                    .select('id,titulo,categoria,subcategoria')
                    .in('id', docIds);

                if (!docsError && Array.isArray(docs)) {
                    const docMap = new Map(docs.map(doc => [String(doc.id), doc]));
                    observations = observations.map(obs => {
                        const doc = docMap.get(String(obs.form_id));
                        if (doc) {
                            return {
                                ...obs,
                                form_title: doc.titulo,
                                form_categoria: doc.categoria,
                                form_subcategoria: doc.subcategoria
                            };
                        }
                        return obs;
                    });
                } else if (docsError) {
                    console.warn('⚠️ No se pudieron cargar títulos de subdocumentos para observaciones:', docsError.message || docsError);
                }
            }
        } catch (joinError) {
            console.warn('⚠️ Error enriqueciendo observaciones con títulos de documentos:', joinError);
        }

        res.json({ 
            success: true, 
            observations 
        });

    } catch (error) {
        console.error('Error obteniendo observaciones:', error);
        res.status(500).json({ 
            success: false, 
            error: 'Error obteniendo observaciones' 
        });
    }
});

// Actualizar observación (estado, texto y/o clasificación)
app.put('/api/observations/:observationId', async (req, res) => {
    try {
        const { observationId } = req.params;
        const { status, description, classification } = req.body;

        const updates = { updated_at: new Date().toISOString() };
        if (status) updates.status = status;
        if (description !== undefined) updates.description = description;
        if (classification) updates.classification = classification;

        if (Object.keys(updates).length === 1) {
            return res.status(400).json({ 
                success: false, 
                error: 'No se enviaron campos para actualizar' 
            });
        }

        const { data, error } = await supabase
            .from('observaciones')
            .update(updates)
            .eq('id', observationId)
            .select()
            .single();

        if (error) throw error;

        res.json({ 
            success: true, 
            observation: data 
        });

    } catch (error) {
        console.error('Error actualizando observación:', error);
        res.status(500).json({ 
            success: false, 
            error: 'Error actualizando observación' 
        });
    }
});

// Eliminar observación (solo quien la creó)
app.delete('/api/observations/:observationId', async (req, res) => {
    try {
        const { observationId } = req.params;
        const requesterId = req.user.id; // identidad verificada por authenticateToken

        // Verificar autoría antes de borrar
        const { data: obs, error: fetchError } = await supabase
            .from('observaciones')
            .select('id, user_id')
            .eq('id', observationId)
            .single();

        if (fetchError) throw fetchError;

        if (obs && obs.user_id && String(obs.user_id) !== String(requesterId)) {
            return res.status(403).json({
                success: false,
                error: 'Solo quien creó la observación puede eliminarla'
            });
        }

        const { error } = await supabase
            .from('observaciones')
            .delete()
            .eq('id', observationId);

        if (error) throw error;

        res.json({ 
            success: true 
        });

    } catch (error) {
        console.error('Error eliminando observación:', error);
        res.status(500).json({ 
            success: false, 
            error: 'Error eliminando observación' 
        });
    }
});

// ============================================
// ENDPOINTS PARA LEDGER INTEGRITY
// ============================================

// Guardar validación de libro mayor
app.post('/api/ledger-integrity/save', async (req, res) => {
    try {
        const { datasetId, results, status, entityId, commitmentId } = req.body;
        const userId = req.user.id; // identidad verificada por authenticateToken (no la cabecera user-id)

        console.log('🔍🔍🔍 DIAGNÓSTICO COMPLETO EN SERVIDOR saveLedgerIntegrity:');
        console.log('  userId:', userId);
        console.log('  datasetId:', datasetId);
        console.log('  resultsCount:', results?.length || 0);
        console.log('  status:', status);
        console.log('  entityId:', entityId);
        console.log('  commitmentId:', commitmentId);

        if (!userId || !datasetId || !results) {
            return res.status(400).json({
                success: false,
                error: 'Faltan datos requeridos'
            });
        }

        // Crear el run principal con entity_id y commitment_id
        const { data: run, error: runError } = await supabase
            .from('ledger_integrity_runs')
            .insert({
                dataset_id: datasetId,
                user_id: userId,
                entity_id: entityId || null,
                commitment_id: commitmentId || null,
                status: status || 'completed',
                meta: {
                    totalAccounts: results.length,
                    generatedAt: new Date().toISOString()
                }
            })
            .select()
            .single();

        if (runError) throw runError;

        console.log('✅ Ledger integrity run creado con ID:', run.id, 'entity_id:', run.entity_id, 'commitment_id:', run.commitment_id);

        // Guardar cada fila de resultados con entity_id y commitment_id
        const rows = results.map(result => ({
            run_id: run.id,
            account_id: result.accountId || null,
            group_content_id: result.groupContentId || null,
            label: result.label || '',
            account_code: result.accountCode || '',
            level: result.level || 0,
            is_group: result.isGroup || false,
            prelim: result.prelim || 0,
            ledger: result.ledger || null,
            adjustments: result.adjustments || 0,
            current: result.current || 0,
            previous: result.previous || null,
            difference: result.difference || null,
            order_index: result.orderIndex || 0,
            flags: result.flags || null,
            entity_id: entityId || null,
            commitment_id: commitmentId || null
        }));

        const { data: insertedRows, error: rowsError } = await supabase
            .from('ledger_integrity_rows')
            .insert(rows)
            .select();

        if (rowsError) throw rowsError;

        console.log('✅ Ledger integrity rows insertadas:', insertedRows?.length || 0);

        res.json({
            success: true,
            run: run,
            rows: insertedRows || []
        });

    } catch (error) {
        console.error('Error guardando validación:', error);
        res.status(500).json({
            success: false,
            error: 'Error guardando validación'
        });
    }
});

// Obtener validaciones de libro mayor filtradas
app.get('/api/ledger-integrity/:datasetId', async (req, res) => {
    try {
        const { datasetId } = req.params;
        const userId = req.user.id; // identidad verificada por authenticateToken (no la cabecera user-id)
        const { entity_id, commitment_id } = req.query;

        console.log('🔍🔍🔍 DIAGNÓSTICO COMPLETO getLedgerIntegrity:');
        console.log('  datasetId:', datasetId);
        console.log('  userId:', userId);
        console.log('  entity_id:', entity_id);
        console.log('  commitment_id:', commitment_id);

        if (!userId) {
            console.error('❌ ERROR: userId es null/undefined');
            return res.status(400).json({
                success: false,
                error: 'userId es requerido'
            });
        }

        if (!datasetId) {
            console.error('❌ ERROR: datasetId es null/undefined');
            return res.status(400).json({
                success: false,
                error: 'datasetId es requerido'
            });
        }

        // Construir query base para runs
        let runsQuery = supabase
            .from('ledger_integrity_runs')
            .select('*')
            .eq('dataset_id', datasetId)
            .eq('user_id', userId);

        // Aplicar filtros de entidad/compromiso si están disponibles
        if (entity_id) {
            console.log('🔍 Filtrando ledger integrity runs por entity_id:', entity_id);
            runsQuery = runsQuery.eq('entity_id', entity_id);
        }
        if (commitment_id) {
            console.log('🔍 Filtrando ledger integrity runs por commitment_id:', commitment_id);
            runsQuery = runsQuery.eq('commitment_id', commitment_id);
        }

        const { data: runs, error: runsError } = await runsQuery.order('created_at', { ascending: false }).limit(1);

        if (runsError) {
            console.error('❌ Error en consulta de ledger integrity runs:', runsError);
            throw runsError;
        }

        if (!runs || runs.length === 0) {
            console.log('ℹ️ No se encontraron runs de ledger integrity para el contexto');
            return res.json({
                success: true,
                run: null,
                rows: []
            });
        }

        const run = runs[0];
        console.log('✅ Ledger integrity run encontrado:', run.id);

        // Obtener las filas correspondientes a este run
        let rowsQuery = supabase
            .from('ledger_integrity_rows')
            .select('*')
            .eq('run_id', run.id);

        // También filtrar las filas por entity_id y commitment_id
        if (entity_id) {
            rowsQuery = rowsQuery.eq('entity_id', entity_id);
        }
        if (commitment_id) {
            rowsQuery = rowsQuery.eq('commitment_id', commitment_id);
        }

        const { data: rows, error: rowsError } = await rowsQuery.order('order_index', { ascending: true });

        if (rowsError) {
            console.error('❌ Error en consulta de ledger integrity rows:', rowsError);
            throw rowsError;
        }

        console.log('✅ Retornando', rows?.length || 0, 'filas de ledger integrity');
        res.json({
            success: true,
            run: run,
            rows: rows || []
        });

    } catch (error) {
        console.error('❌ Error obteniendo validaciones de ledger integrity:', error);
        console.error('❌ Stack trace:', error.stack);
        res.status(500).json({
            success: false,
            error: 'Error obteniendo validaciones de ledger integrity',
            details: error.message
        });
    }
});

// ENDPOINTS PARA FINANCIAL GROUPS RESULTS
// ============================================

// Guardar resultados de grupos financieros
app.post('/api/financial-groups-results/save', async (req, res) => {
    try {
        const { datasetId, results, status, entityId, commitmentId } = req.body;
        const userId = req.user.id; // identidad verificada por authenticateToken (no la cabecera user-id)
        
        console.log('🔍🔍🔍 DIAGNÓSTICO COMPLETO EN SERVIDOR saveFinancialGroupsResults:');
        console.log('  userId:', userId);
        console.log('  datasetId:', datasetId);
        console.log('  resultsCount:', results?.length || 0);
        console.log('  status:', status);
        console.log('  entityId:', entityId);
        console.log('  commitmentId:', commitmentId);
        console.log('  hasResults:', !!results);
        
        // Verificar datos requeridos
        if (!userId) {
            console.error('❌ ERROR CRÍTICO: userId es null/undefined en el servidor');
            return res.status(400).json({ 
                success: false, 
                error: 'userId es requerido' 
            });
        }
        
        if (!datasetId) {
            console.error('❌ ERROR CRÍTICO: datasetId es null/undefined en el servidor');
            return res.status(400).json({ 
                success: false, 
                error: 'datasetId es requerido' 
            });
        }
        
        if (!results || results.length === 0) {
            console.error('❌ ERROR CRÍTICO: results está vacío o es null en el servidor');
            return res.status(400).json({ 
                success: false, 
                error: 'results es requerido y no puede estar vacío' 
            });
        }

        // Normalizar nombres de propiedades: aceptar snake_case y camelCase
        function normalizeFinancialGroupRow(row) {
            if (!row || typeof row !== 'object') return row;
            return {
                accountName: row.accountName || row.account_name || '',
                accountCode: row.accountCode || row.account_code || '',
                preliminary: row.preliminary !== undefined ? row.preliminary : 0,
                adjustments: row.adjustments !== undefined ? row.adjustments : 0,
                finalCurrent: row.finalCurrent !== undefined ? row.finalCurrent : row.final_current !== undefined ? row.final_current : 0,
                finalPrevious: row.finalPrevious !== undefined ? row.finalPrevious : row.final_previous !== undefined ? row.final_previous : 0,
                level: row.level !== undefined ? row.level : 0,
                isParent: row.isParent !== undefined ? row.isParent : row.is_parent !== undefined ? row.is_parent : false,
                hasChildren: row.hasChildren !== undefined ? row.hasChildren : row.has_children !== undefined ? row.has_children : false,
                rowId: row.rowId !== undefined ? row.rowId : row.row_id !== undefined ? row.row_id : '',
                parentId: row.parentId !== undefined ? row.parentId : row.parent_id !== undefined ? row.parent_id : '',
                ledgerMissing: row.ledgerMissing !== undefined ? row.ledgerMissing : row.ledger_missing !== undefined ? row.ledger_missing : false,
                groupContentId: row.groupContentId || row.group_content_id || '',
                accountId: row.accountId || row.account_id || '',
                nodeType: row.nodeType || row.node_type || ''
            };
        }

        const normalizedResults = results.map(normalizeFinancialGroupRow);

        // Mostrar muestra de datos recibidos
        console.log('🔍 Muestra de datos recibidos en servidor (primeros 3):');
        normalizedResults.slice(0, 3).forEach((row, i) => {
            console.log(`  Row ${i}:`, {
                accountName: row.accountName,
                accountCode: row.accountCode,
                preliminary: row.preliminary,
                adjustments: row.adjustments,
                finalCurrent: row.finalCurrent,
                finalPrevious: row.finalPrevious
            });
        });
        
        // Verificar si todos los valores son 0
        const allZeros = normalizedResults.every(row => 
            (row.preliminary === 0 || row.preliminary === undefined || row.preliminary === null) &&
            (row.adjustments === 0 || row.adjustments === undefined || row.adjustments === null) &&
            (row.finalCurrent === 0 || row.finalCurrent === undefined || row.finalCurrent === null) &&
            (row.finalPrevious === 0 || row.finalPrevious === undefined || row.finalPrevious === null)
        );
        
        console.log('🔍 ¿Todos los valores son 0?', allZeros);
        
        if (allZeros) {
            console.warn('⚠️ ADVERTENCIA: Todos los valores de grupos financieros son 0');
        }

        // Crear el snapshot principal
        console.log('🔍 Creando snapshot en financial_group_snapshots...');
        const { data: snapshot, error: snapshotError } = await supabase
            .from('financial_group_snapshots')
            .insert({
                dataset_id: datasetId,
                user_id: userId,
                generated_at: new Date().toISOString(),
                meta: { 
                    totalRows: normalizedResults.length,
                    generatedAt: new Date().toISOString(),
                    status: status || 'completed',
                    entityId: entityId || null,
                    commitmentId: commitmentId || null,
                    allZeros: allZeros
                }
            })
            .select('id, meta, generated_at')
            .single();

        if (snapshotError) {
            console.error('❌ ERROR creando snapshot:', snapshotError);
            console.error('❌ Detalles del error:', JSON.stringify(snapshotError, null, 2));
            throw snapshotError;
        }

        console.log('✅ Snapshot creado exitosamente:', snapshot.id);

        // VALIDACIÓN Y FILTRADO ANTES DE GUARDAR
        console.log('🔍 Aplicando filtrado a grupos financieros...');
        
        const filteredResults = normalizedResults.filter((result, index) => {
            // Guardar todos los grupos con nombre, incluso si tienen valor 0 o nombre con prefijo '-'
            const shouldKeep = result.accountName && result.accountName.trim() !== '';
            
            // Log para primeras 5 filas
            if (index < 5) {
                console.log(`🔍 Filtro grupo ${index}:`, {
                    accountName: result.accountName,
                    accountCode: result.accountCode,
                    preliminary: result.preliminary,
                    adjustments: result.adjustments,
                    finalCurrent: result.finalCurrent,
                    finalPrevious: result.finalPrevious,
                    shouldKeep
                });
            }
            
            return shouldKeep;
        });
        
        console.log(`🔍 Filtrado de grupos: ${filteredResults.length} de ${normalizedResults.length} grupos pasaron el filtro`);
        
        // Función de conversión segura para números
        function safeConvertNumber(value) {
            if (value === null || value === undefined || value === '') {
                return 0;
            }
            
            if (typeof value === 'number' && Number.isFinite(value)) {
                return value;
            }
            
            const stringValue = String(value).trim();
            
            // Manejar paréntesis (valores negativos)
            if (stringValue.startsWith('(') && stringValue.endsWith(')')) {
                const innerValue = stringValue.slice(1, -1).trim();
                const converted = safeConvertNumber(innerValue);
                return -Math.abs(converted);
            }
            
            // Remover comas y símbolos
            let cleanValue = stringValue.replace(/,/g, '').replace(/[$€£¥]/g, '');
            
            // Manejar signos
            const isNegative = cleanValue.startsWith('-') || cleanValue.endsWith('-');
            cleanValue = cleanValue.replace(/^-|-$/g, '');
            
            const parsed = parseFloat(cleanValue);
            
            if (Number.isFinite(parsed) && !isNaN(parsed)) {
                return isNegative ? -Math.abs(parsed) : parsed;
            }
            
            return 0;
        }
        
        // Actualizar el snapshot para incluir los grupos financieros filtrados y limpios
        const updatedMeta = {
            ...snapshot.meta,
            groups: filteredResults.map(result => ({
                accountName: (result.accountName || '').trim(),
                accountCode: (result.accountCode || '').trim(),
                preliminary: safeConvertNumber(result.preliminary),
                adjustments: safeConvertNumber(result.adjustments),
                finalCurrent: safeConvertNumber(result.finalCurrent),
                finalPrevious: safeConvertNumber(result.finalPrevious),
                level: parseInt(result.level) || 0,
                isParent: Boolean(result.isParent),
                rowId: String(result.rowId || ''),
                parentId: String(result.parentId || ''),
                hasChildren: Boolean(result.hasChildren),
                ledgerMissing: Boolean(result.ledgerMissing)
            }))
        };

        console.log('🔍 Actualizando snapshot con grupos financieros...');
        const { data: updatedSnapshot, error: updateError } = await supabase
            .from('financial_group_snapshots')
            .update({ meta: updatedMeta })
            .eq('id', snapshot.id)
            .select()
            .single();

        if (updateError) {
            console.error('❌ ERROR actualizando snapshot con grupos:', updateError);
            console.error('❌ Detalles del error:', JSON.stringify(updateError, null, 2));
            throw updateError;
        }

        console.log('✅ Grupos financieros guardados en snapshot meta:', {
            snapshotId: snapshot.id,
            groupsCount: updatedMeta.groups.length,
            firstGroup: updatedMeta.groups[0]
        });

        res.json({ 
            success: true, 
            snapshot: updatedSnapshot,
            groupsCount: updatedMeta.groups.length
        });

    } catch (error) {
        console.error('❌ Error guardando resultados de grupos financieros:', error);
        console.error('❌ Stack trace:', error.stack);
        res.status(500).json({ 
            success: false, 
            error: 'Error guardando resultados de grupos financieros',
            details: error.message
        });
    }
});

// Endpoint para verificar datos guardados en la base de datos
app.get('/api/verify-database-data', requireAdmin, async (req, res) => {
    try {
        // Contar registros en cada tabla usando Supabase
        const [conjuntosResult, assignmentsResult, adjustmentsResult, ledgerResult] = await Promise.all([
            supabase.from('conjuntos_datos').select('*', { count: 'exact', head: true }),
            supabase.from('account_assignments').select('*', { count: 'exact', head: true }),
            supabase.from('ajustes_financieros').select('*', { count: 'exact', head: true }),
            supabase.from('ledger_integrity_runs').select('*', { count: 'exact', head: true })
        ]);
        
        // Obtener últimos registros
        const [latestConjuntos, latestAssignments, latestAdjustments] = await Promise.all([
            supabase.from('conjuntos_datos').select('archivo_original, created_at').order('created_at', { ascending: false }).limit(1),
            supabase.from('account_assignments').select('*').order('created_at', { ascending: false }).limit(3),
            supabase.from('ajustes_financieros').select('*').order('created_at', { ascending: false }).limit(3)
        ]);
        
        // Verificar errores
        if (conjuntosResult.error) throw conjuntosResult.error;
        if (assignmentsResult.error) throw assignmentsResult.error;
        if (adjustmentsResult.error) throw adjustmentsResult.error;
        if (ledgerResult.error) throw ledgerResult.error;
        
        if (latestConjuntos.error) throw latestConjuntos.error;
        if (latestAssignments.error) throw latestAssignments.error;
        if (latestAdjustments.error) throw latestAdjustments.error;
        
        res.json({
            success: true,
            data: {
                counts: {
                    conjuntos_datos: conjuntosResult.count || 0,
                    account_assignments: assignmentsResult.count || 0,
                    ajustes_financieros: adjustmentsResult.count || 0,
                    ledger_integrity_runs: ledgerResult.count || 0
                },
                latest: {
                    excel_file: latestConjuntos.data && latestConjuntos.data.length > 0 ? {
                        filename: latestConjuntos.data[0].archivo_original,
                        created_at: latestConjuntos.data[0].created_at
                    } : null,
                    recent_assignments: latestAssignments.data || [],
                    recent_adjustments: latestAdjustments.data || []
                },
                timestamp: new Date().toISOString()
            }
        });
        
    } catch (error) {
        console.error('Error verificando datos:', error);
        res.status(500).json({ 
            success: false, 
            error: error.message || 'Error verificando datos' 
        });
    }
});

// Endpoint de debug para obtener datasets (SOLO ADMINISTRADORES)
app.get('/api/debug/datasets', requireAdmin, async (req, res) => {
    try {
        const { data: datasets, error: datasetsError } = await supabase
            .from('conjuntos_datos')
            .select('id, nombre, user_id, fecha_importacion')
            .order('fecha_importacion', { ascending: false })
            .limit(5);

        if (datasetsError) throw datasetsError;

        console.log('Debug - Datasets encontrados:', datasets?.length || 0);

        res.json({
            success: true,
            data: datasets || []
        });
        
    } catch (error) {
        console.error('Error en debug datasets:', error);
        res.status(500).json({ 
            success: false, 
            error: error.message 
        });
    }
});

// Endpoint temporal para ver estructura de tablas
app.get('/api/debug/tables', requireAdmin, async (req, res) => {
    try {
        const tableName = req.query.table || 'conjuntos_datos';
        
        const { data, error } = await supabase
            .from(tableName)
            .select('*')
            .limit(1);
        
        if (error) {
            return res.json({ success: false, error: error.message, table: tableName });
        }
        
        if (data && data.length > 0) {
            const columns = Object.keys(data[0]);
            res.json({ 
                success: true, 
                table: tableName,
                columns: columns,
                sampleRow: data[0] 
            });
        } else {
            res.json({ 
                success: true, 
                table: tableName,
                message: 'No data found',
                columns: [] 
            });
        }
    } catch (error) {
        res.json({ success: false, error: error.message });
    }
});

// ============================================
// API PARA GRUPOS FINANCIEROS
// ============================================

// Guardar un grupo financiero
app.post('/api/financial-groups/save', async (req, res) => {
    try {
        const { datasetId, groupId, name, type, parentLabel, value, meta } = req.body;
        const userId = req.user.id; // identidad verificada por authenticateToken (no la cabecera user-id)
        
        if (!datasetId || !groupId || !name) {
            return res.status(400).json({ 
                success: false, 
                error: 'Faltan datos requeridos: datasetId, groupId, name' 
            });
        }
        
        console.log('Guardando grupo financiero:', { datasetId, groupId, name, userId });
        
        // Crear un snapshot para este grupo si no existe uno reciente
        const { data: existingSnapshot, error: existingError } = await supabase
            .from('financial_group_snapshots')
            .select('*')
            .eq('dataset_id', datasetId)
            .order('generated_at', { ascending: false })
            .limit(1)
            .single();
        
        let targetSnapshot;
        if (existingError || !existingSnapshot) {
            // Crear nuevo snapshot
            const { data: newSnapshot, error: newError } = await supabase
                .from('financial_group_snapshots')
                .insert({
                    dataset_id: datasetId,
                    user_id: userId,
                    generated_at: new Date().toISOString()
                })
                .select()
                .single();
            
            if (newError) throw newError;
            targetSnapshot = newSnapshot;
        } else {
            targetSnapshot = existingSnapshot;
        }
        
        // Insertar en financial_group_rows
        const { data, error } = await supabase
            .from('financial_group_rows')
            .insert({
                snapshot_id: targetSnapshot.id,
                group_content_id: groupId,
                parent_row_id: null,
                name: name,
                level: 0,
                is_group: type === 'group',
                prelim: 0,
                adjustments: 0,
                current: value || 0,
                previous: 0,
                order_index: 0,
                metadata: meta || {}
            })
            .select()
            .single();
        
        if (error) {
            console.error('Error guardando grupo financiero:', error);
            return res.status(500).json({ 
                success: false, 
                error: error.message 
            });
        }
        
        console.log('Grupo financiero guardado exitosamente:', data);
        res.json({ 
            success: true, 
            group: data 
        });
        
    } catch (error) {
        console.error('Error en endpoint de grupos financieros:', error);
        res.status(500).json({ 
            success: false, 
            error: 'Error guardando grupo financiero' 
        });
    }
});

// Obtener grupos financieros de un dataset (usando solo snapshots)
app.get('/api/financial-groups/:datasetId', async (req, res) => {
    try {
        const { datasetId } = req.params;
        const userId = req.user.id; // identidad verificada por authenticateToken (no la cabecera user-id)
        
        console.log('🔍 DEBUG getFinancialGroups:', { datasetId, userId });
        
        // Primero, verificar si hay snapshots para este dataset
        const { data: allSnapshots, error: allError } = await supabase
            .from('financial_group_snapshots')
            .select('*')
            .eq('dataset_id', datasetId);
            
        console.log('🔍 Todos los snapshots del usuario:', allSnapshots?.length || 0);
        if (allSnapshots && allSnapshots.length > 0) {
            console.log('🔍 IDs de datasets con snapshots:', allSnapshots.map(s => s.dataset_id));
        }
        
        // Obtener el snapshot más reciente para este dataset
        const { data: snapshot, error: snapshotError } = await supabase
            .from('financial_group_snapshots')
            .select('*')
            .eq('dataset_id', datasetId)
            .order('generated_at', { ascending: false })
            .limit(1)
            .single();
            
        if (snapshotError || !snapshot) {
            console.log('🔍 No se encontró snapshot para dataset:', datasetId, 'Error:', snapshotError);
            console.log('🔍 Buscando snapshots con dataset_id similar...');
            
            // Buscar snapshots que puedan coincidir parcialmente
            const { data: similarSnapshots } = await supabase
                .from('financial_group_snapshots')
                .select('*')
                .ilike('dataset_id', `%${datasetId}%`);
                
            console.log('🔍 Snapshots similares encontrados:', similarSnapshots?.length || 0);
            
            return res.json({ 
                success: true, 
                groups: [],
                debug: {
                    datasetId,
                    userId,
                    totalUserSnapshots: allSnapshots?.length || 0,
                    similarSnapshots: similarSnapshots?.length || 0
                }
            });
        }
        
        // Extraer los datos de grupos financieros desde el campo meta del snapshot
        const groupsData = snapshot.meta?.groups || [];
        
        console.log('✅ Grupos financieros retornados desde snapshot meta:', groupsData.length);
        console.log('🔍 Estructura del snapshot:', {
            id: snapshot.id,
            dataset_id: snapshot.dataset_id,
            user_id: snapshot.user_id,
            generated_at: snapshot.generated_at,
            hasMeta: !!snapshot.meta,
            metaKeys: snapshot.meta ? Object.keys(snapshot.meta) : [],
            groupsCount: groupsData.length
        });
        
        res.json({ 
            success: true, 
            groups: groupsData 
        });
        
    } catch (error) {
        console.error('Error en endpoint de grupos financieros:', error);
        res.status(500).json({ 
            success: false, 
            error: 'Error obteniendo grupos financieros' 
        });
    }
});

// Obtener el snapshot más reciente de grupos financieros y sus filas
app.get('/api/financial-groups-results/:datasetId/latest', async (req, res) => {
    const { datasetId } = req.params;
    const userId = req.user.id; // identidad verificada por authenticateToken (no la cabecera user-id)

    if (!datasetId || !userId) {
        return res.status(400).json({
            success: false,
            error: 'Se requiere datasetId y una sesión autenticada'
        });
    }

    try {
        const { data: snapshot, error: snapshotError } = await supabase
            .from('financial_group_snapshots')
            .select('*')
            .eq('dataset_id', datasetId)
            .order('generated_at', { ascending: false })
            .limit(1)
            .single();

        if (snapshotError && snapshotError.code !== 'PGRST116') {
            console.error('Error obteniendo snapshot de grupos financieros:', snapshotError);
            return res.status(500).json({ success: false, error: snapshotError.message });
        }

        if (!snapshot) {
            return res.json({ success: true, snapshot: null, rows: [] });
        }

        let rows = [];

        try {
            const { data: rowsData, error: rowsError } = await supabase
                .from('financial_group_rows')
                .select('*')
                .eq('snapshot_id', snapshot.id)
                .order('order_index', { ascending: true });

            if (rowsError) {
                console.warn('⚠️ No se pudo leer financial_group_rows, usando snapshot.meta.groups:', rowsError.message);
                rows = snapshot.meta?.groups || [];
            } else {
                rows = rowsData || [];
            }
        } catch (tableError) {
            console.warn('⚠️ Error consultando financial_group_rows, usando snapshot.meta.groups:', tableError.message);
            rows = snapshot.meta?.groups || [];
        }

        res.json({
            success: true,
            snapshot,
            rows: rows
        });

    } catch (error) {
        console.error('Error en endpoint de snapshot de grupos financieros:', error);
        res.status(500).json({ success: false, error: 'Error obteniendo snapshot de grupos financieros' });
    }
});

// Listar snapshots previos de grupos financieros
app.get('/api/financial-groups-results/:datasetId/history', async (req, res) => {
    const { datasetId } = req.params;
    const userId = req.user.id; // identidad verificada por authenticateToken (no la cabecera user-id)
    const { limit = 5 } = req.query;

    if (!datasetId || !userId) {
        return res.status(400).json({
            success: false,
            error: 'Se requiere datasetId y una sesión autenticada'
        });
    }

    const parsedLimit = Math.max(1, Math.min(Number(limit) || 5, 50));

    try {
        const { data: snapshots, error } = await supabase
            .from('financial_group_snapshots')
            .select('*')
            .eq('dataset_id', datasetId)
            .order('generated_at', { ascending: false })
            .limit(parsedLimit);

        if (error) {
            console.error('Error obteniendo historial de snapshots de grupos financieros:', error);
            return res.status(500).json({ success: false, error: error.message });
        }

        res.json({ success: true, snapshots: snapshots || [] });

    } catch (error) {
        console.error('Error en endpoint de historial de snapshots:', error);
        res.status(500).json({ success: false, error: 'Error obteniendo historial de snapshots' });
    }
});

// Obtener assignments de un dataset
app.get('/api/assignments/:datasetId', async (req, res) => {
    try {
        const { datasetId } = req.params;
        const userId = req.user.id; // identidad verificada por authenticateToken (no la cabecera user-id)
        
        console.log('Loading assignments for dataset:', datasetId, 'user:', userId);
        
        // Paginar: Supabase/PostgREST limita cada respuesta a ~1000 filas (max-rows)
        const PAGE_SIZE = 1000;
        const baseQuery = supabase
            .from('account_assignments')
            .select('*')
            .eq('dataset_id', datasetId)
            .order('position', { ascending: true });

        let data = [];
        let error = null;
        for (let from = 0; ; from += PAGE_SIZE) {
            const { data: page, error: pageError } = await baseQuery.range(from, from + PAGE_SIZE - 1);
            if (pageError) {
                error = pageError;
                break;
            }
            data = data.concat(page || []);
            if (!page || page.length < PAGE_SIZE) break;
        }

        if (error) {
            console.error('Error loading assignments:', error);
            return res.status(500).json({ success: false, error: error.message });
        }
        
        console.log('Assignments loaded:', data?.length || 0);
        res.json({ success: true, assignments: data || [] });
        
    } catch (error) {
        console.error('Error in assignments endpoint:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

// Obtener cuentas estáticas del catálogo
app.get('/api/catalog-accounts', async (req, res) => {
    try {
        console.log('Loading catalog accounts...');
        
        const { data, error } = await supabase
            .from('cuentas_contables')
            .select('*')
            .eq('is_active', true)
            .order('level', { ascending: true })
            .order('code', { ascending: true });
        
        if (error) {
            console.error('Error loading catalog accounts:', error);
            return res.status(500).json({ success: false, error: error.message });
        }
        
        console.log('Catalog accounts loaded:', data?.length || 0);
        res.json({ success: true, accounts: data || [] });
        
    } catch (error) {
        console.error('Error in catalog accounts endpoint:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

// API PARA CUENTAS CONTABLES
// ============================================

// Obtener cuenta por código
app.get('/api/accounts/by-code/:code', async (req, res) => {
    try {
        const { code } = req.params;
        const userId = req.user.id; // identidad verificada por authenticateToken (no la cabecera user-id)
        const datasetId = req.headers['dataset-id'];
        
        if (!code || !userId) {
            return res.status(400).json({
                success: false,
                error: 'Se requiere code y una sesión autenticada'
            });
        }
        
        console.log('Getting account by code:', code, 'user:', userId, 'dataset:', datasetId);
        
        // Buscar en cuentas_contables como hace /api/accounts/unassigned
        let query;
        if (datasetId) {
            // Si hay datasetId específico, buscar ese dataset
            query = supabase
                .from('conjuntos_datos')
                .select('*')
                .eq('id', datasetId)
                .eq('user_id', userId);
        } else {
            // Si no hay datasetId, buscar el dataset activo
            query = supabase
                .from('conjuntos_datos')
                .select('*')
                .eq('user_id', userId)
                .eq('is_active', true)
                .order('fecha_importacion', { ascending: false })
                .limit(1);
        }
        
        const { data: conjuntoData, error: conjuntoError } = await query;
        
        if (conjuntoError || !conjuntoData || conjuntoData.length === 0) {
            console.error('Error obteniendo datos del dataset:', conjuntoError);
            return res.status(404).json({ 
                success: false, 
                error: 'No se encontraron datos del dataset' 
            });
        }

        const conjunto = Array.isArray(conjuntoData) ? conjuntoData[0] : conjuntoData;
        
        // Obtener cuentas desde la base de datos con sus UUIDs reales (como /api/accounts/unassigned)
        console.log('Obteniendo cuenta desde cuentas_contables...');
        let { data: dbAccounts, error: dbError } = await supabase
            .from('cuentas_contables')
            .select('*')
            .eq('conjunto_id', conjunto.id)
            .eq('numero_cuenta', code)
            .single();

        if (dbError || !dbAccounts) {
            console.error('Cuenta no encontrada en cuentas_contables:', dbError);
            return res.status(404).json({ 
                success: false, 
                error: 'Cuenta no encontrada' 
            });
        }
        
        console.log('Account found in cuentas_contables:', dbAccounts);
        
        res.json({ 
            success: true, 
            data: dbAccounts 
        });
        
    } catch (error) {
        console.error('Error en endpoint de cuenta por código:', error);
        res.status(500).json({ 
            success: false, 
            error: 'Error obteniendo cuenta por código' 
        });
    }
});

// Guardar una cuenta contable
app.post('/api/accounts/save', async (req, res) => {
    try {
        const { datasetId, code, name, value, currentYearValue, previousYearValue, debit, credit, meta } = req.body;
        const userId = req.user.id; // identidad verificada por authenticateToken (no la cabecera user-id)
        
        if (!datasetId || !code || !name) {
            return res.status(400).json({
                success: false,
                error: 'Faltan datos requeridos: datasetId, code, name'
            });
        }

        console.log('Guardando cuenta contable:', { datasetId, code, name, userId });

        // Obtener el dataset para obtener entity_id y commitment_id
        const { data: dataset, error: datasetError } = await supabase
            .from('conjuntos_datos')
            .select('entity_id, commitment_id')
            .eq('id', datasetId)
            .single();

        if (datasetError) {
            console.warn('No se pudo obtener el dataset para entity_id/commitment_id:', datasetError);
        }

        const { data, error } = await supabase
            .from('cuentas_contables')
            .insert({
                conjunto_id: datasetId,
                numero_cuenta: code,
                nombre_cuenta: name,
                debito_actual: value > 0 ? value : 0,
                credito_actual: value < 0 ? Math.abs(value) : 0,
                debito_anterior: 0,
                credito_anterior: 0,
                entity_id: dataset?.entity_id || null,
                commitment_id: dataset?.commitment_id || null,
                meta: {
                    ...(meta || {}),
                    // Guardar valores originales para que /api/accounts/unassigned los use
                    currentYearOriginal: value || 0,
                    previousYearOriginal: previousYearValue || 0
                }
            })
            .select()
            .single();
        
        if (error) {
            console.error('Error guardando cuenta contable:', error);
            return res.status(500).json({ 
                success: false, 
                error: error.message 
            });
        }
        
        console.log('Cuenta contable guardada exitosamente:', data);
        res.json({ 
            success: true, 
            account: data 
        });
        
    } catch (error) {
        console.error('Error en endpoint de cuentas contables:', error);
        res.status(500).json({ 
            success: false, 
            error: 'Error guardando cuenta contable' 
        });
    }
});

// Guardar cuentas contables en lote
app.post('/api/accounts/batch-save', async (req, res) => {
    try {
        const { datasetId, accounts } = req.body;
        const userId = req.user.id; // identidad verificada por authenticateToken (no la cabecera user-id)

        if (!datasetId || !accounts || !Array.isArray(accounts)) {
            return res.status(400).json({
                success: false,
                error: 'Faltan datos requeridos: datasetId, accounts (array)'
            });
        }

        console.log('Guardando cuentas en lote:', { datasetId, count: accounts.length, userId });

        // Obtener el dataset para obtener entity_id y commitment_id
        const { data: dataset, error: datasetError } = await supabase
            .from('conjuntos_datos')
            .select('entity_id, commitment_id')
            .eq('id', datasetId)
            .single();

        if (datasetError) {
            console.warn('No se pudo obtener el dataset para entity_id/commitment_id:', datasetError);
        }

        // Preparar datos para inserción
        const accountsToInsert = accounts.map(account => ({
            conjunto_id: datasetId,
            code: account.code,
            name: account.name,
            value: account.value || 0,
            current_year_value: account.currentYearValue || 0,
            previous_year_value: account.previousYearValue || 0,
            debit: account.debit || 0,
            credit: account.credit || 0,
            entity_id: dataset?.entity_id || null,
            commitment_id: dataset?.commitment_id || null,
            meta: account.meta || null
        }));
        
        const { data, error } = await supabase
            .from('cuentas_contables')
            .insert(accountsToInsert)
            .select();
        
        if (error) {
            console.error('Error guardando cuentas en lote:', error);
            return res.status(500).json({ 
                success: false, 
                error: error.message 
            });
        }
        
        console.log('Cuentas guardadas en lote exitosamente:', data?.length || 0);
        res.json({ 
            success: true, 
            accounts: data || [],
            count: data?.length || 0
        });
        
    } catch (error) {
        console.error('Error en endpoint de cuentas en lote:', error);
        res.status(500).json({ 
            success: false, 
            error: 'Error guardando cuentas en lote' 
        });
    }
});

// Endpoint temporal para inspeccionar estructura de tabla
app.get('/api/inspect-table/:tableName', requireAdmin, async (req, res) => {
    try {
        const { tableName } = req.params;
        
        // Consultar información de columnas de la tabla
        const { data, error } = await supabase
            .from('information_schema.columns')
            .select('column_name, data_type, is_nullable')
            .eq('table_schema', 'public')
            .eq('table_name', tableName)
            .order('ordinal_position');
        
        if (error) {
            return res.status(500).json({ 
                success: false, 
                error: error.message 
            });
        }
        
        res.json({ 
            success: true, 
            tableName,
            columns: data || []
        });
        
    } catch (error) {
        res.status(500).json({ 
            success: false, 
            error: error.message 
        });
    }
});

// Endpoint para crear tabla financial_groups directamente
app.post('/api/create-financial-groups-table', requireAdmin, async (req, res) => {
    try {
        console.log('Creando tabla financial_groups...');
        
        // SQL para crear la tabla
        const createTableSQL = `
            CREATE TABLE IF NOT EXISTS public.financial_groups (
                id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
                dataset_id UUID NOT NULL REFERENCES public.conjuntos_datos(id) ON DELETE CASCADE,
                group_id TEXT NOT NULL,
                name TEXT NOT NULL,
                type TEXT DEFAULT 'group',
                parent_label TEXT,
                value DECIMAL DEFAULT 0,
                meta JSONB DEFAULT '{}',
                user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
                created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL,
                updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL
            );
        `;
        
        const { data, error } = await supabase.rpc('exec_sql', { sql_statement: createTableSQL });
        
        if (error) {
            console.error('Error creando tabla financial_groups:', error);
            return res.status(500).json({ success: false, error: error.message });
        }
        
        console.log('Tabla financial_groups creada exitosamente');
        
        // Crear índices
        const indexSQL = `
            CREATE INDEX IF NOT EXISTS idx_financial_groups_dataset_id ON public.financial_groups(dataset_id);
            CREATE INDEX IF NOT EXISTS idx_financial_groups_user_id ON public.financial_groups(user_id);
            CREATE INDEX IF NOT EXISTS idx_financial_groups_group_id ON public.financial_groups(group_id);
        `;
        
        const indexStatements = indexSQL.split(';').filter(stmt => stmt.trim());
        
        for (const statement of indexStatements) {
            await supabase.rpc('exec_sql', { sql_statement: statement.trim() });
        }
        
        console.log('Índices creados exitosamente');
        
        res.json({ 
            success: true, 
            message: 'Tabla financial_groups creada exitosamente' 
        });
        
    } catch (error) {
        console.error('Error creando tabla financial_groups:', error);
        res.status(500).json({ 
            success: false, 
            error: error.message 
        });
    }
});

// Endpoint para verificar columnas de cuentas_contables
app.post('/api/fix-cuentas-contables', requireAdmin, async (req, res) => {
    try {
        console.log('Verificando/actualizando tabla cuentas_contables...');
        
        // Añadir columnas si no existen
        const alterSQL = `
            ALTER TABLE public.cuentas_contables 
            ADD COLUMN IF NOT EXISTS meta JSONB DEFAULT '{}';
            
            ALTER TABLE public.cuentas_contables 
            ADD COLUMN IF NOT EXISTS created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW();
            
            ALTER TABLE public.cuentas_contables 
            ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW();
        `;
        
        const statements = alterSQL.split(';').filter(stmt => stmt.trim());
        const results = [];
        
        for (const statement of statements) {
            try {
                const { data, error } = await supabase.rpc('exec_sql', { sql_statement: statement });
                
                if (error) {
                    console.log('Error en alter table:', error);
                    results.push({ statement: statement.substring(0, 50) + '...', error: error.message });
                } else {
                    console.log('Alter table OK:', statement.substring(0, 50) + '...');
                    results.push({ statement: statement.substring(0, 50) + '...', success: true });
                }
            } catch (err) {
                console.log('Error ejecutando alter:', err.message);
                results.push({ statement: statement.substring(0, 50) + '...', error: err.message });
            }
        }
        
        res.json({ 
            success: true, 
            message: 'Tabla cuentas_contables verificada/actualizada',
            results: results
        });
        
    } catch (error) {
        console.error('Error verificando cuentas_contables:', error);
        res.status(500).json({ 
            success: false, 
            error: error.message 
        });
    }
});

// ============================================
// ENDPOINT PARA CREAR TABLA DE CONSULTAS
// ============================================
app.post('/api/crear-tabla-consultas', requireAdmin, async (req, res) => {
    try {
        const results = [];
        
        // Crear tabla consultas
        try {
            const { error } = await supabase.rpc('create_table_consultas');
            if (error) {
                // Si la función no existe, crear la tabla manualmente
                const { error: tableError } = await supabase
                    .from('consultas')
                    .select('id')
                    .limit(1);
                
                if (tableError && tableError.code === 'PGRST116') {
                    // La tabla no existe, necesitamos crearla manualmente en SQL
                    results.push({
                        statement: 'CREATE TABLE consultas',
                        error: 'Tabla necesita ser creada manualmente en Supabase Dashboard. Por favor, crea la tabla con la siguiente estructura:',
                        sql: `
CREATE TABLE public.consultas (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    numero VARCHAR(50) NOT NULL UNIQUE,
    nombre VARCHAR(255) NOT NULL,
    descripcion TEXT,
    objetivos TEXT,
    tipo VARCHAR(100),
    fecha_vencimiento DATE,
    fecha_creacion TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    fecha_envio TIMESTAMP WITH TIME ZONE,
    estado VARCHAR(50) DEFAULT 'borrador',
    instrucciones TEXT,
    mensaje_correo TEXT,
    asignar_todos BOOLEAN DEFAULT false,
    usuario_asignado VARCHAR(255),
    question_sets JSONB DEFAULT '[]',
    archivos_adjuntos JSONB DEFAULT '[]',
    metadata JSONB DEFAULT '{}',
    entity_id TEXT,
    commitment_id TEXT,
    creada_por VARCHAR(100),
    activa BOOLEAN DEFAULT true,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);
                        `
                    });
                } else {
                    results.push({
                        statement: 'CREATE TABLE consultas',
                        success: true,
                        message: 'Tabla consultas ya existe'
                    });
                }
            } else {
                results.push({
                    statement: 'CREATE TABLE consultas',
                    success: true
                });
            }
        } catch (err) {
            results.push({
                statement: 'CREATE TABLE consultas',
                error: err.message
            });
        }

        // Crear tabla consulta_envios
        try {
            const { error } = await supabase
                .from('consulta_envios')
                .select('id')
                .limit(1);
            
            if (error && error.code === 'PGRST116') {
                results.push({
                    statement: 'CREATE TABLE consulta_envios',
                    error: 'Tabla necesita ser creada manualmente en Supabase Dashboard',
                    sql: `
CREATE TABLE public.consulta_envios (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    consulta_id UUID REFERENCES public.consultas(id) ON DELETE CASCADE,
    consulta_numero VARCHAR(50) NOT NULL,
    consulta_nombre VARCHAR(255) NOT NULL,
    fecha_vencimiento DATE,
    mensaje TEXT NOT NULL,
    destinatarios JSONB NOT NULL,
    resultados_envio JSONB NOT NULL,
    fecha_envio TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    exitos INTEGER DEFAULT 0,
    fallidos INTEGER DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);
                    `
                });
            } else {
                results.push({
                    statement: 'CREATE TABLE consulta_envios',
                    success: true,
                    message: 'Tabla consulta_envios ya existe'
                });
            }
        } catch (err) {
            results.push({
                statement: 'CREATE TABLE consulta_envios',
                error: err.message
            });
        }

        // Crear tabla contacts
        try {
            const { error } = await supabase
                .from('contacts')
                .select('id')
                .limit(1);
            
            if (error && error.code === 'PGRST116') {
                results.push({
                    statement: 'CREATE TABLE contacts',
                    error: 'Tabla necesita ser creada manualmente en Supabase Dashboard',
                    sql: `
CREATE TABLE public.contacts (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    email VARCHAR(255) NOT NULL UNIQUE,
    phone VARCHAR(50),
    company VARCHAR(255),
    role VARCHAR(100),
    active BOOLEAN DEFAULT true,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);
                    `
                });
            } else {
                results.push({
                    statement: 'CREATE TABLE contacts',
                    success: true,
                    message: 'Tabla contacts ya existe'
                });
            }
        } catch (err) {
            results.push({
                statement: 'CREATE TABLE contacts',
                error: err.message
            });
        }

        // Intentar insertar contactos de ejemplo si la tabla existe
        try {
            const { error } = await supabase
                .from('contacts')
                .upsert([
                    { name: 'S&D Inversiones', email: 'contacto@sdinversiones.com', company: 'S&D Inversiones', role: 'Empresa' },
                    { name: 'Administración', email: 'admin@cfeinsight.com', company: 'CFE INSIGHT', role: 'Administrador' }
                ]);
            
            if (!error) {
                results.push({
                    statement: 'INSERT contacts examples',
                    success: true,
                    message: 'Contactos de ejemplo insertados'
                });
            }
        } catch (err) {
            results.push({
                statement: 'INSERT contacts examples',
                error: err.message
            });
        }
        
        res.json({ 
            success: true, 
            message: 'Verificación de tablas completada',
            results: results,
            instructions: 'Si alguna tabla muestra error, por favor créala manualmente en Supabase Dashboard usando el SQL proporcionado'
        });
        
    } catch (error) {
        console.error('Error verificando tablas de consultas:', error);
        res.status(500).json({ 
            success: false, 
            error: error.message 
        });
    }
});

// ============================================
// ENDPOINT PARA OBTENER CONSULTAS
// ============================================
app.get('/api/consultas', async (req, res) => {
    try {
        const { entity_id, commitment_id } = req.query;

        let query = supabase
            .from('consultas')
            .select('*')
            .eq('activa', true);

        if (entity_id) {
            query = query.eq('entity_id', entity_id);
        }
        if (commitment_id) {
            query = query.eq('commitment_id', commitment_id);
        }

        const { data: consultas, error } = await query
            .order('fecha_creacion', { ascending: false });

        if (error) {
            console.error('Error obteniendo consultas:', error);
            return res.status(500).json({
                success: false,
                error: 'Error al obtener las consultas'
            });
        }

        res.json({
            success: true,
            consultas: consultas || []
        });

    } catch (error) {
        console.error('Error en endpoint /api/consultas:', error);
        res.status(500).json({
            success: false,
            error: 'Error interno del servidor'
        });
    }
});


// ============================================
// FUNCIÓN PARA CALCULAR PROGRESO DE CONSULTA
// ============================================
function calcularProgreso(consulta) {
    let progreso = 0;
    let totalItems = 0;
    
    // Revisar si tiene instrucciones (20%)
    totalItems++;
    if (consulta.instrucciones && consulta.instrucciones.trim()) {
        progreso++;
    }
    
    // Revisar si tiene conjuntos de preguntas (40%)
    totalItems++;
    if (Array.isArray(consulta.question_sets) && consulta.question_sets.length > 0) {
        progreso++;
    }
    
    // Revisar si tiene archivos (20%)
    totalItems++;
    if (consulta.archivos_count > 0) {
        progreso++;
    }
    
    // Revisar si está enviada (20%)
    totalItems++;
    if (consulta.estado === 'enviada' || consulta.estado === 'completada') {
        progreso++;
    }
    
    // Calcular porcentaje
    const porcentaje = totalItems > 0 ? Math.round((progreso / totalItems) * 100) : 0;
    
    return {
        porcentaje: porcentaje,
        estado: porcentaje === 100 ? 'completado' : porcentaje >= 50 ? 'en_progreso' : 'incompleto'
    };
}

// ============================================
// ENDPOINTS PARA ARCHIVOS DE CONSULTAS (Supabase Storage)
// ============================================
const CONSULTAS_BUCKET = 'consultas-archivos';

// Multer para archivos de consultas: acepta cualquier tipo (el input usa accept="*/*")
const consultaUpload = multer({
    storage: storage,
    limits: { fileSize: 50 * 1024 * 1024 }
});

function sanitizeFileName(name) {
    return (name || 'archivo')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9._-]/g, '_');
}

// Subir un archivo de consulta al bucket
app.post('/api/consultas/archivo', consultaUpload.single('file'), async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ success: false, error: 'No se recibió ningún archivo' });
        }

        const { numero, setId, entity_id, commitment_id } = req.body;
        const originalName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
        const safeName = sanitizeFileName(originalName);
        const filePath = [
            entity_id || 'sin-entidad',
            commitment_id || 'sin-compromiso',
            numero || 'sin-numero',
            setId || 'general',
            `${Date.now()}_${safeName}`
        ].join('/');

        const { error } = await supabase.storage
            .from(CONSULTAS_BUCKET)
            .upload(filePath, req.file.buffer, {
                contentType: req.file.mimetype || 'application/octet-stream',
                upsert: true
            });

        if (error) {
            console.error('Error subiendo archivo a Storage:', error);
            return res.status(500).json({
                success: false,
                error: 'Error al subir el archivo: ' + error.message
            });
        }

        res.json({
            success: true,
            path: filePath,
            name: originalName,
            size: req.file.size,
            type: req.file.mimetype
        });
    } catch (error) {
        console.error('Error en POST /api/consultas/archivo:', error);
        res.status(500).json({ success: false, error: 'Error interno al subir el archivo' });
    }
});

// Generar URL firmada temporal para abrir/descargar un archivo
app.get('/api/consultas/archivo', async (req, res) => {
    try {
        const filePath = req.query.path;
        if (!filePath) {
            return res.status(400).json({ success: false, error: 'Falta el parámetro path' });
        }

        const { data, error } = await supabase.storage
            .from(CONSULTAS_BUCKET)
            .createSignedUrl(filePath, 60 * 60);

        if (error || !data || !data.signedUrl) {
            console.error('Error generando URL firmada:', error);
            return res.status(404).json({ success: false, error: 'No se pudo generar la URL del archivo' });
        }

        res.json({ success: true, url: data.signedUrl });
    } catch (error) {
        console.error('Error en GET /api/consultas/archivo:', error);
        res.status(500).json({ success: false, error: 'Error interno al obtener el archivo' });
    }
});

// Eliminar un archivo del bucket
app.delete('/api/consultas/archivo', requireDestructive, async (req, res) => {
    try {
        const filePath = req.body?.path || req.query.path;
        if (!filePath) {
            return res.status(400).json({ success: false, error: 'Falta el parámetro path' });
        }

        const { error } = await supabase.storage
            .from(CONSULTAS_BUCKET)
            .remove([filePath]);

        if (error) {
            console.error('Error eliminando archivo de Storage:', error);
            return res.status(500).json({ success: false, error: 'Error al eliminar el archivo: ' + error.message });
        }

        res.json({ success: true });
    } catch (error) {
        console.error('Error en DELETE /api/consultas/archivo:', error);
        res.status(500).json({ success: false, error: 'Error interno al eliminar el archivo' });
    }
});

// ============================================
// ENDPOINT PARA OBTENER HISTORIAL DE CONSULTAS
// ============================================
app.get('/api/historial-consultas', async (req, res) => {
    try {
        const { entity_id, commitment_id } = req.query;

        // Obtener consultas ordenadas por fecha de creación,
        // filtradas por entidad/compromiso cuando vienen en el query
        let query = supabase
            .from('consultas')
            .select('*');

        if (entity_id) {
            query = query.eq('entity_id', entity_id);
        }
        if (commitment_id) {
            query = query.eq('commitment_id', commitment_id);
        }

        const { data: consultas, error } = await query
            .order('created_at', { ascending: false });

        if (error) {
            console.error('Error obteniendo historial de consultas:', error);
            return res.status(500).json({
                success: false,
                error: 'Error al obtener el historial: ' + error.message
            });
        }

        // Cargar el último envío registrado por consulta para resolver contactos
        const numeros = (consultas || []).map(c => c.numero).filter(Boolean);
        const destinatariosPorConsulta = {};

        if (numeros.length) {
            const { data: envios } = await supabase
                .from('consulta_envios')
                .select('consulta_numero, destinatarios, fecha_envio')
                .in('consulta_numero', numeros)
                .order('fecha_envio', { ascending: false });

            (envios || []).forEach(envio => {
                if (!destinatariosPorConsulta[envio.consulta_numero]) {
                    destinatariosPorConsulta[envio.consulta_numero] = envio.destinatarios;
                }
            });
        }

        // Cache de clientes por entidad para no repetir consultas
        const clientesPorEntidad = new Map();
        const getClientesEntidad = async (entityId) => {
            if (!clientesPorEntidad.has(entityId)) {
                const clientes = await resolveEntityClients(entityId).catch(() => []);
                clientesPorEntidad.set(entityId, clientes);
            }
            return clientesPorEntidad.get(entityId);
        };

        // Formatear datos para el historial con los campos específicos
        const historial = [];
        for (const consulta of consultas) {
            let contactos = consulta.usuario_asignado || null;

            // 1) Destinatarios del último envío registrado
            if (!contactos) {
                const dest = destinatariosPorConsulta[consulta.numero];
                if (Array.isArray(dest) && dest.length) {
                    contactos = dest.map(d => d.name || d.email).join(', ');
                }
            }

            // 2) Clientes asignados a la entidad
            if (!contactos && consulta.entity_id) {
                const clientes = await getClientesEntidad(consulta.entity_id);
                if (clientes.length) {
                    contactos = clientes.map(c => c.name).join(', ');
                }
            }

            historial.push({
                documento_consulta: consulta.nombre, // Solo el nombre de la consulta
                estado: consulta.estado || 'borrador', // Estado
                progreso: calcularProgreso(consulta), // Progreso calculado
                fecha_vencimiento: consulta.fecha_vencimiento, // Fecha de vencimiento
                contactos: contactos || 'Sin asignar', // Contactos
                id: consulta.id,
                numero: consulta.numero,
                nombre: consulta.nombre,
                entity_id: consulta.entity_id,
                commitment_id: consulta.commitment_id
            });
        }

        res.json({
            success: true,
            historial: historial,
            total: historial.length
        });

    } catch (error) {
        console.error('Error en endpoint /api/historial-consultas:', error);
        res.status(500).json({
            success: false,
            error: 'Error interno del servidor al obtener historial'
        });
    }
});

// ============================================
// ENDPOINT PARA OBTENER UNA CONSULTA ESPECÍFICA
// ============================================
app.get('/api/consultas/:numero', async (req, res) => {
    try {
        const { numero } = req.params;

        if (!numero) {
            return res.status(400).json({
                success: false,
                error: 'El número de consulta es requerido'
            });
        }

        // Obtener consulta específica
        const { data: consulta, error } = await supabase
            .from('consultas')
            .select('*')
            .eq('numero', numero)
            .single();

        if (error) {
            if (error.code === 'PGRST116') {
                return res.status(404).json({
                    success: false,
                    error: 'Consulta no encontrada'
                });
            }
            console.error('Error obteniendo consulta:', error);
            return res.status(500).json({
                success: false,
                error: 'Error al obtener la consulta: ' + error.message
            });
        }

        res.json({
            success: true,
            consulta: consulta
        });

    } catch (error) {
        console.error('Error en endpoint /api/consultas/:numero:', error);
        res.status(500).json({
            success: false,
            error: 'Error interno del servidor al obtener la consulta'
        });
    }
});

// ============================================
// ENDPOINT PARA GUARDAR CONSULTA
// ============================================
app.post('/api/guardar-consulta', async (req, res) => {
    try {
        const {
            numero,
            nombre,
            fechaVencimiento,
            instrucciones,
            mensaje,
            asignarTodos,
            usuario,
            questionSets,
            entity_id,
            commitment_id,
            workspaceData
        } = req.body;

        // Validar datos requeridos
        if (!numero || !nombre) {
            return res.status(400).json({
                success: false,
                error: 'El número y nombre de la consulta son requeridos'
            });
        }

        const normalizedQuestionSets = Array.isArray(questionSets) ? questionSets : [];
        const normalizedWorkspaceData = (workspaceData && typeof workspaceData === 'object' && !Array.isArray(workspaceData))
            ? workspaceData
            : {};
        const archivosCount = normalizedQuestionSets.reduce((total, set) => {
            if (!set || !Array.isArray(set.uploadedFiles)) return total;
            return total + set.uploadedFiles.length;
        }, 0);

        // Primero verificar si la consulta ya existe
        const { data: existingConsulta, error: checkError } = await supabase
            .from('consultas')
            .select('id, estado')
            .eq('numero', numero)
            .single();

        let consulta, error;

        if (checkError && checkError.code === 'PGRST116') {
            // No existe, crear nueva
            const result = await supabase
                .from('consultas')
                .insert({
                    numero: numero,
                    nombre: nombre,
                    fecha_vencimiento: fechaVencimiento || null,
                    instrucciones: instrucciones || null,
                    mensaje_correo: mensaje || null,
                    asignar_todos: asignarTodos || false,
                    usuario_asignado: usuario || null,
                    question_sets: normalizedQuestionSets,
                    archivos_count: archivosCount,
                    entity_id: entity_id || null,
                    commitment_id: commitment_id || null,
                    workspace_data: normalizedWorkspaceData,
                    estado: 'borrador',
                    updated_at: new Date().toISOString()
                })
                .select()
                .single();
            
            consulta = result.data;
            error = result.error;
        } else if (checkError) {
            // Error al verificar
            error = checkError;
        } else {
            // Ya existe, actualizar
            const result = await supabase
                .from('consultas')
                .update({
                    nombre: nombre,
                    fecha_vencimiento: fechaVencimiento || null,
                    instrucciones: instrucciones || null,
                    mensaje_correo: mensaje || null,
                    asignar_todos: asignarTodos || false,
                    usuario_asignado: usuario || null,
                    question_sets: normalizedQuestionSets,
                    archivos_count: archivosCount,
                    // Solo actualizar contexto si viene con valor: evita que un guardado
                    // sin entity_id/commitment_id borre el contexto ya guardado
                    ...(entity_id ? { entity_id } : {}),
                    ...(commitment_id ? { commitment_id } : {}),
                    ...(workspaceData !== undefined ? { workspace_data: normalizedWorkspaceData } : {}),
                    updated_at: new Date().toISOString()
                })
                .eq('numero', numero)
                .select()
                .single();
            
            consulta = result.data;
            error = result.error;
        }

        if (error) {
            console.error('Error guardando consulta:', error);
            return res.status(500).json({
                success: false,
                error: 'Error al guardar la consulta: ' + error.message
            });
        }

        res.json({
            success: true,
            message: 'Consulta guardada exitosamente',
            consulta: consulta
        });

    } catch (error) {
        console.error('Error en endpoint /api/guardar-consulta:', error);
        res.status(500).json({
            success: false,
            error: 'Error interno del servidor al guardar la consulta'
        });
    }
});

// ============================================
// ENDPOINT PARA ENVIAR CONSULTA POR CORREO
// ============================================
app.post('/api/enviar-consulta', async (req, res) => {
    try {
        const {
            consultaNumero,
            consultaNombre,
            fechaVencimiento,
            asignarTodos,
            usuario,
            entity_id,
            mensaje,
            instrucciones,
            questionSets,
            timestamp
        } = req.body;

        // Validar datos requeridos
        if (!consultaNumero || !consultaNombre || !fechaVencimiento || !mensaje) {
            return res.status(400).json({
                success: false,
                error: 'Faltan datos requeridos para enviar la consulta'
            });
        }

        // Determinar destinatarios
        let destinatarios = [];
        
        if (asignarTodos) {
            if (entity_id) {
                // Obtener los usuarios asignados como 'cliente' de la entidad
                try {
                    const clientUsers = await resolveEntityClients(entity_id);
                    destinatarios = clientUsers
                        .filter(u => u.email)
                        .map(u => ({
                            email: u.email,
                            name: u.name || u.email.split('@')[0]
                        }));
                } catch (clientsError) {
                    console.error('Error obteniendo clientes de la entidad:', clientsError);
                    return res.status(500).json({
                        success: false,
                        error: 'Error al obtener los clientes de la entidad'
                    });
                }

                if (destinatarios.length === 0) {
                    return res.status(400).json({
                        success: false,
                        error: 'La entidad no tiene clientes asignados'
                    });
                }
            } else {
                // Sin entidad asociada: obtener todos los contactos de la base de datos
                const { data: contacts, error } = await supabase
                    .from('contacts')
                    .select('email, name')
                    .eq('active', true);

                if (error) {
                    console.error('Error obteniendo contactos:', error);
                    return res.status(500).json({
                        success: false,
                        error: 'Error al obtener los contactos'
                    });
                }

                destinatarios = contacts.map(contact => ({
                    email: contact.email,
                    name: contact.name || 'Contacto'
                }));
            }
        } else if (usuario) {
            // Validar formato de email del usuario
            const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
            if (!emailRegex.test(usuario)) {
                return res.status(400).json({
                    success: false,
                    error: 'El formato del correo electrónico no es válido'
                });
            }
            
            destinatarios = [{
                email: usuario,
                name: usuario.split('@')[0]
            }];
        }

        if (destinatarios.length === 0) {
            return res.status(400).json({
                success: false,
                error: 'No se encontraron destinatarios válidos'
            });
        }

        // Preparar contenido del correo
        const asunto = `Consulta: ${consultaNombre} - ${consultaNumero}`;
        
        // Construir HTML del correo
        const htmlContent = `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
                <div style="background: #1e3a8a; color: white; padding: 20px; text-align: center; border-radius: 8px 8px 0 0;">
                    <h1 style="margin: 0; font-size: 24px;">CFE INSIGHT</h1>
                    <p style="margin: 5px 0 0 0; opacity: 0.9;">Sistema de Auditoría</p>
                </div>
                
                <div style="background: #f5f7fb; padding: 30px; border: 1px solid #e1e5e9; border-radius: 0 0 8px 8px;">
                    <h2 style="color: #1e3a8a; margin-top: 0;">Nueva Consulta Asignada</h2>
                    
                    <div style="background: white; padding: 20px; border-radius: 6px; margin: 20px 0;">
                        <p style="margin: 0 0 10px 0;"><strong>Código de consulta:</strong> ${consultaNumero}</p>
                        <p style="margin: 0 0 10px 0;"><strong>Nombre:</strong> ${consultaNombre}</p>
                        <p style="margin: 0 0 10px 0;"><strong>Fecha de vencimiento:</strong> ${new Date(fechaVencimiento).toLocaleDateString('es-MX')}</p>
                        <p style="margin: 0 0 10px 0;"><strong>Fecha de envío:</strong> ${new Date(timestamp).toLocaleDateString('es-MX')}</p>
                    </div>
                    
                    ${instrucciones ? `
                    <div style="background: #fff7dc; padding: 15px; border-left: 4px solid #facc15; margin: 20px 0;">
                        <h3 style="margin-top: 0; color: #7c6a00;">Instrucciones:</h3>
                        <p style="margin: 10px 0; white-space: pre-wrap;">${instrucciones}</p>
                    </div>
                    ` : ''}
                    
                    <div style="margin: 20px 0;">
                        <h3 style="color: #1e3a8a;">Mensaje:</h3>
                        <div style="background: white; padding: 20px; border-radius: 6px; white-space: pre-wrap;">
                            ${mensaje}
                        </div>
                    </div>
                    
                    ${questionSets && questionSets.length > 0 ? `
                    <div style="margin: 20px 0;">
                        <h3 style="color: #1e3a8a;">Conjuntos de preguntas:</h3>
                        ${questionSets.map((set, index) => `
                            <div style="background: white; padding: 15px; border-radius: 6px; margin: 10px 0; border-left: 4px solid #42a5f5;">
                                <h4 style="margin-top: 0; color: #1976d2;">${set.title || 'Sin nombre'}</h4>
                                ${set.questionTitle ? `<p style="margin: 5px 0;"><strong>Pregunta:</strong> ${set.questionTitle}</p>` : ''}
                                ${set.questionDetails ? `<p style="margin: 5px 0; white-space: pre-wrap;">${set.questionDetails}</p>` : ''}
                                ${set.uploadedFiles && set.uploadedFiles.length > 0 ? `
                                    <p style="margin: 10px 0 0 0;"><strong>Archivos adjuntos:</strong></p>
                                    <ul style="margin: 5px 0; padding-left: 20px;">
                                        ${set.uploadedFiles.map(file => `<li>${file.name || 'Archivo'}</li>`).join('')}
                                    </ul>
                                ` : ''}
                            </div>
                        `).join('')}
                    </div>
                    ` : ''}
                    
                    <div style="text-align: center; margin: 30px 0;">
                        <p style="color: #64748b; font-size: 14px;">
                            Este es un mensaje automático del sistema CFE INSIGHT.<br>
                            Por favor, responda a esta consulta antes de la fecha de vencimiento.
                        </p>
                    </div>
                </div>
            </div>
        `;

        // Generar notificaciones del sistema (sin envío de correo real)
        const enviosPromises = destinatarios.map(async (destinatario) => {
            try {
                // Simular envío de notificación
                console.log(`📧 Notificación generada para ${destinatario.email}`);
                console.log(`📋 Asunto: ${asunto}`);
                console.log(`📄 Contenido: Resumen de consulta asignada`);
                
                // Generar ID de notificación simulada
                const notificationId = `notif_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
                
                return {
                    success: true,
                    email: destinatario.email,
                    notificationId: notificationId,
                    type: 'system_notification',
                    message: 'Notificación del sistema generada exitosamente'
                };
            } catch (error) {
                console.error(`❌ Error generando notificación para ${destinatario.email}:`, error);
                return {
                    success: false,
                    email: destinatario.email,
                    error: error.message
                };
            }
        });

        // Esperar a que todos los correos se envíen
        const resultados = await Promise.all(enviosPromises);
        
        // Verificar si todos los envíos fueron exitosos
        const exitosos = resultados.filter(r => r.success);
        const fallidos = resultados.filter(r => !r.success);

        if (fallidos.length > 0) {
            console.warn(`⚠️ ${fallidos.length} correos fallaron de ${destinatarios.length} totales`);
        }

        // Actualizar el estado de la consulta a 'enviada'
        try {
            const { error: updateError } = await supabase
                .from('consultas')
                .update({
                    estado: 'enviada',
                    updated_at: new Date().toISOString()
                })
                .eq('numero', consultaNumero);
                
            if (updateError) {
                console.error('Error actualizando estado de consulta:', updateError);
            } else {
                console.log('✅ Estado de consulta actualizado a "enviada"');
            }
        } catch (error) {
            console.error('Error actualizando estado:', error);
        }

        // Guardar registro del envío en la base de datos
        try {
            const envioRecord = {
                consulta_numero: consultaNumero,
                consulta_nombre: consultaNombre,
                fecha_vencimiento: fechaVencimiento,
                mensaje: mensaje,
                destinatarios: destinatarios,
                resultados_envio: resultados,
                fecha_envio: new Date().toISOString()
            };

            // La columna de contadores puede llamarse 'exitos' (schema original)
            // o no existir; intentamos con ella y sin ella como respaldo.
            let { error: dbError } = await supabase
                .from('consulta_envios')
                .insert({ ...envioRecord, exitos: exitosos.length, fallidos: fallidos.length });

            if (dbError && dbError.code === 'PGRST204') {
                ({ error: dbError } = await supabase
                    .from('consulta_envios')
                    .insert({ ...envioRecord, exitosos: exitosos.length, fallidos: fallidos.length }));
            }

            if (dbError && dbError.code === 'PGRST204') {
                ({ error: dbError } = await supabase
                    .from('consulta_envios')
                    .insert(envioRecord));
            }

            if (dbError) {
                console.error('Error guardando registro de envío:', dbError);
            }
        } catch (error) {
            console.error('Error en base de datos:', error);
        }

        res.json({
            success: true,
            message: `Notificaciones del sistema generadas para ${exitosos.length} destinatarios${fallidos.length > 0 ? ` (${fallidos.length} fallidos)` : ''}`,
            resultados: {
                total: destinatarios.length,
                exitosos: exitosos.length,
                fallidos: fallidos.length,
                tipo: 'notificaciones_sistema'
            }
        });

    } catch (error) {
        console.error('Error en endpoint /api/enviar-consulta:', error);
        res.status(500).json({
            success: false,
            error: 'Error interno del servidor'
        });
    }
});

// ============================================
// NOTIFICATIONS API ENDPOINTS
// ============================================

// Get user notifications
app.get('/api/notifications', requireAuth, async (req, res) => {
    const userId = getAuthenticatedUserId(req);
    
    if (!userId) {
        return res.status(401).json({ success: false, error: 'User ID required' });
    }
    
    try {
        console.log(`🔍 Getting notifications for user ${userId}`);
        
        const { data, error } = await supabase
            .from('notifications')
            .select('*')
            .eq('user_id', userId)
            .order('created_at', { ascending: false })
            .limit(50);
            
        if (error) {
            console.error('❌ Error fetching notifications:', error);
            return res.status(500).json({ success: false, error: 'Failed to fetch notifications' });
        }
        
        console.log(`✅ Found ${data?.length || 0} notifications`);
        res.json({ success: true, data: data || [] });
    } catch (error) {
        console.error('❌ Error getting notifications:', error);
        res.status(500).json({ success: false, error: 'Failed to fetch notifications' });
    }
});

// Create new notification
app.post('/api/notifications', requireRoles(['admin','administrador','programador','socio','auditor','auditor_senior'], 'NOTIFICATIONS_DENIED', 'No autorizado para crear notificaciones.'), async (req, res) => {
    const userId = getAuthenticatedUserId(req);
    const { title, message, type = 'info', metadata = null } = req.body;
    
    if (!userId || !title || !message) {
        return res.status(400).json({ 
            success: false, 
            error: 'User ID, title, and message are required' 
        });
    }
    
    try {
        console.log(`🔍 Creating notification for user ${userId}: ${title}`);
        
        const { data, error } = await supabase
            .from('notifications')
            .insert({
                user_id: userId,
                title,
                message,
                type,
                metadata,
                read: false
            })
            .select()
            .single();
            
        if (error) {
            console.error('❌ Error creating notification:', error);
            return res.status(500).json({ success: false, error: 'Failed to create notification' });
        }
        
        console.log('✅ Notification created successfully');
        res.json({ success: true, data });
    } catch (error) {
        console.error('❌ Error creating notification:', error);
        res.status(500).json({ success: false, error: 'Failed to create notification' });
    }
});

// Mark notification as read
app.put('/api/notifications/:id/read', requireAuth, async (req, res) => {
    const { id } = req.params;
    const userId = getAuthenticatedUserId(req);
    
    console.log(`🔍 Mark notification as read - ID: ${id}, User: ${userId}`);
    
    if (!userId) {
        console.log('❌ User ID missing');
        return res.status(401).json({ success: false, error: 'User ID required' });
    }
    
    try {
        console.log(`🔍 Starting notification ${id} as read for user ${userId}`);

        // Check if ID is a virtual ID (contains prefix) or real UUID
        const isVirtualId = !id.match(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
        
        if (isVirtualId) {
            console.log(`🔍 Detected virtual ID: ${id}, skipping UUID lookup`);
        } else {
            // 1) Try to update by real UUID first
            console.log(`🔍 Attempting to update notification by UUID: ${id} for user: ${userId}`);
            const { data: updatedById, error: updateByIdError } = await supabase
                .from('notifications')
                .update({
                    read: true,
                    read_at: new Date().toISOString(),
                    updated_at: new Date().toISOString()
                })
                .eq('id', id)
                .eq('user_id', userId)
                .select()
                .single();

            console.log(`📊 Update by UUID result:`, { updatedById, updateByIdError });

            if (updateByIdError && updateByIdError.code !== 'PGRST116') { // PGRST116 = no rows
                console.error('❌ Error updating notification by UUID:', updateByIdError);
                return res.status(500).json({ success: false, error: 'Failed to mark notification as read' });
            }

            if (updatedById) {
                console.log('✅ Notification marked as read by UUID:', updatedById.id);

                // Also mark any sibling notifications (legacy duplicates) for same user
                const virtualId = updatedById.metadata?.virtual_id;
                const commitmentId = updatedById.metadata?.commitment_id;
                try {
                    if (virtualId || commitmentId) {
                        const siblingFilter = [];
                        if (virtualId) siblingFilter.push(`metadata->>virtual_id.eq.${virtualId}`);
                        if (commitmentId) siblingFilter.push(`metadata->>commitment_id.eq.${commitmentId}`);

                        if (siblingFilter.length > 0) {
                            const { error: siblingError } = await supabase
                                .from('notifications')
                                .update({
                                    read: true,
                                    read_at: new Date().toISOString(),
                                    updated_at: new Date().toISOString()
                                })
                                .eq('user_id', userId)
                                .neq('id', updatedById.id)
                                .or(siblingFilter.join(','));

                            if (siblingError) {
                                console.warn('⚠️ Could not mark sibling notifications as read:', siblingError);
                            } else {
                                console.log('✅ Sibling notifications (duplicates) marked as read');
                            }
                        }
                    }
                } catch (dupError) {
                    console.warn('⚠️ Error marking sibling notifications as read:', dupError);
                }

                return res.json({ success: true, data: updatedById });
            }
        }

        // 2) Fallback: check if this ID is a virtual_id stored in metadata
        const { data: existingByVirtualId, error: checkVirtualError } = await supabase
            .from('notifications')
            .select('*')
            .eq('user_id', userId)
            .eq('metadata->>virtual_id', id)
            .maybeSingle();

        if (checkVirtualError && checkVirtualError.code !== 'PGRST116') {
            console.error('❌ Error checking virtual_id:', checkVirtualError);
            return res.status(500).json({ success: false, error: 'Failed to mark notification as read' });
        }

        if (existingByVirtualId) {
            console.log(`📝 Found notification by virtual_id ${id}, updating...`);
            const { data: updatedVirtual, error: updateVirtualError } = await supabase
                .from('notifications')
                .update({
                    read: true,
                    read_at: new Date().toISOString(),
                    updated_at: new Date().toISOString()
                })
                .eq('id', existingByVirtualId.id)
                .eq('user_id', userId)
                .select()
                .single();

            if (updateVirtualError) {
                console.error('❌ Error updating notification by virtual_id:', updateVirtualError);
                return res.status(500).json({ success: false, error: 'Failed to mark notification as read' });
            }

            console.log('✅ Notification marked as read by virtual_id');
            return res.json({ success: true, data: updatedVirtual });
        }

        // 3) If not found, create a new notification (for legacy virtual IDs)
        console.log(`📝 Notification ${id} not found, creating virtual notification...`);

        let title = 'Notificación del sistema';
        let message = 'Notificación marcada como leída';
        let type = 'info';

        if (id.startsWith('deadline-')) {
            title = 'Compromiso próximo a vencer';
            message = 'Tienes un compromiso próximo a vencer';
            type = 'warning';
        } else if (id.startsWith('activity-')) {
            title = 'Actividad reciente';
            message = 'Nueva actividad en el sistema';
            type = 'info';
        }

        const realId = crypto.randomUUID();

        const { data: newNotification, error: createError } = await supabase
            .from('notifications')
            .insert({
                id: realId,
                user_id: userId,
                title,
                message,
                type,
                read: true,
                read_at: new Date().toISOString(),
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
                metadata: {
                    virtual_id: id,
                    source: 'dashboard_virtual'
                }
            })
            .select()
            .single();

        if (createError) {
            console.error('❌ Error creating virtual notification:', createError);
            return res.status(500).json({ success: false, error: 'Failed to create notification' });
        }

        console.log('✅ Virtual notification created and marked as read');
        return res.json({ success: true, data: newNotification });
    } catch (error) {
        console.error('❌ Error marking notification as read:', error);
        console.error('❌ Full error details:', JSON.stringify(error, null, 2));
        res.status(500).json({ success: false, error: 'Failed to mark notification as read' });
    }
});

// Mark all notifications as read
app.put('/api/notifications/read-all', requireAuth, async (req, res) => {
    const userId = getAuthenticatedUserId(req);
    
    if (!userId) {
        return res.status(401).json({ success: false, error: 'User ID required' });
    }
    
    try {
        console.log(`🔍 Marking all notifications as read for user ${userId}`);
        
        const { data, error } = await supabase
            .from('notifications')
            .update({ 
                read: true, 
                read_at: new Date().toISOString(),
                updated_at: new Date().toISOString()
            })
            .eq('user_id', userId)
            .eq('read', false)
            .select();
            
        if (error) {
            console.error('❌ Error marking all notifications as read:', error);
            return res.status(500).json({ success: false, error: 'Failed to mark all notifications as read' });
        }
        
        console.log(`✅ ${data?.length || 0} notifications marked as read`);
        res.json({ success: true, count: data?.length || 0 });
    } catch (error) {
        console.error('❌ Error marking all notifications as read:', error);
        res.status(500).json({ success: false, error: 'Failed to mark all notifications as read' });
    }
});

// Delete notification
app.delete('/api/notifications/:id', requireAuth, async (req, res) => {
    const { id } = req.params;
    const userId = getAuthenticatedUserId(req);
    
    if (!userId) {
        return res.status(401).json({ success: false, error: 'User ID required' });
    }
    
    try {
        console.log(`🔍 Deleting notification ${id} for user ${userId}`);
        
        const { error } = await supabase
            .from('notifications')
            .delete()
            .eq('id', id)
            .eq('user_id', userId);
            
        if (error) {
            console.error('❌ Error deleting notification:', error);
            return res.status(500).json({ success: false, error: 'Failed to delete notification' });
        }
        
        console.log('✅ Notification deleted successfully');
        res.json({ success: true });
    } catch (error) {
        console.error('❌ Error deleting notification:', error);
        res.status(500).json({ success: false, error: 'Failed to delete notification' });
    }
});

// ============================================
// ENDPOINTS PARA GUARDAR CARPETAS Y DOCUMENTOS DE SUBCATEGORÍAS
// ============================================

// Guardar subcarpeta
app.post('/api/subfolders/save', async (req, res) => {
    try {
        const userId = getAuthenticatedUserId(req);
        const { nombre, descripcion, categoria, subcategoria, parent_folder_id, metadata } = req.body;
        const entityId = req.headers['entity-id'] || req.body.entity_id || null;
        const commitmentId = req.headers['commitment-id'] || req.body.commitment_id || null;
        
        if (!userId) {
            return res.status(401).json({ success: false, error: 'Usuario no autenticado' });
        }
        
        if (!nombre || !categoria || !subcategoria) {
            return res.status(400).json({ success: false, error: 'Faltan campos requeridos' });
        }
        
        console.log(`💾 Guardando subcarpeta: ${nombre} en ${categoria}/${subcategoria}`);
        console.log(`📌 Contexto carpeta - entity_id: ${entityId}, commitment_id: ${commitmentId}`);
        
        const insertPayload = {
            nombre,
            descripcion: descripcion || null,
            categoria,
            subcategoria,
            parent_folder_id: parent_folder_id || null,
            user_id: userId,
            entity_id: entityId || null,
            commitment_id: commitmentId || null,
            metadata: metadata || {},
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString()
        };
        let { data: subfolder, error } = await supabase
            .from('subcarpetas')
            .insert([insertPayload])
            .select()
            .single();

        // Fallback: la columna metadata puede no existir en esquemas antiguos
        if (error && /metadata/i.test(error.message || '')) {
            delete insertPayload.metadata;
            ({ data: subfolder, error } = await supabase
                .from('subcarpetas')
                .insert([insertPayload])
                .select()
                .single());
        }

        if (error) {
            console.error('❌ Error guardando subcarpeta:', error);
            return res.status(500).json({ success: false, error: 'Error al guardar la subcarpeta' });
        }
        
        console.log('✅ Subcarpeta guardada exitosamente');
        res.json({
            success: true,
            message: 'Subcarpeta guardada exitosamente',
            subfolder
        });
        
    } catch (error) {
        console.error('❌ Error en endpoint /api/subfolders/save:', error);
        res.status(500).json({ success: false, error: 'Error interno del servidor' });
    }
});

// Mover subcarpeta dentro de otra carpeta (o a la raíz con parentFolderId = null)
app.put('/api/subfolders/move', async (req, res) => {
    try {
        const userId = getAuthenticatedUserId(req);
        const { folderId, parentFolderId } = req.body;

        if (!userId) {
            return res.status(401).json({ success: false, error: 'Usuario no autenticado' });
        }

        if (!folderId) {
            return res.status(400).json({ success: false, error: 'Falta el ID de la carpeta' });
        }

        if (parentFolderId && String(parentFolderId) === String(folderId)) {
            return res.status(400).json({ success: false, error: 'Una carpeta no puede contenerse a sí misma' });
        }

        const { data: subfolder, error } = await supabase
            .from('subcarpetas')
            .update({
                parent_folder_id: parentFolderId || null,
                updated_at: new Date().toISOString()
            })
            .eq('id', folderId)
            .select()
            .single();

        if (error || !subfolder) {
            console.error('❌ Error moviendo subcarpeta:', error);
            return res.status(500).json({ success: false, error: 'Error al mover la subcarpeta' });
        }

        res.json({ success: true, subfolder });
    } catch (error) {
        console.error('❌ Error en endpoint /api/subfolders/move:', error);
        res.status(500).json({ success: false, error: 'Error interno del servidor' });
    }
});

// Renombrar subcarpeta
app.put('/api/subfolders/rename', async (req, res) => {
    try {
        const userId = getAuthenticatedUserId(req);
        const { folderId, nombre } = req.body;

        if (!userId) {
            return res.status(401).json({ success: false, error: 'Usuario no autenticado' });
        }

        const cleanName = (nombre || '').toString().trim();
        if (!folderId || !cleanName) {
            return res.status(400).json({ success: false, error: 'Faltan campos requeridos: folderId, nombre' });
        }

        const { data: subfolder, error } = await supabase
            .from('subcarpetas')
            .update({
                nombre: cleanName,
                updated_at: new Date().toISOString()
            })
            .eq('id', folderId)
            .select()
            .single();

        if (error || !subfolder) {
            console.error('❌ Error renombrando subcarpeta:', error);
            return res.status(500).json({ success: false, error: 'Error al renombrar la subcarpeta' });
        }

        res.json({ success: true, subfolder });
    } catch (error) {
        console.error('❌ Error en endpoint /api/subfolders/rename:', error);
        res.status(500).json({ success: false, error: 'Error interno del servidor' });
    }
});

// Guardar subdocumento
app.post('/api/subdocuments/save', async (req, res) => {
    try {
        const userId = getAuthenticatedUserId(req);
        const { categoria, subcategoria, tipo, titulo, contenido, metadata, parent_folder_id } = req.body;
        const entityId = req.headers['entity-id'] || req.body.entity_id || null;
        const commitmentId = req.headers['commitment-id'] || req.body.commitment_id || null;
        
        if (!userId) {
            return res.status(401).json({ success: false, error: 'Usuario no autenticado' });
        }
        
        if (!categoria || !subcategoria || !tipo || !titulo) {
            return res.status(400).json({ success: false, error: 'Faltan campos requeridos' });
        }
        
        console.log(`💾 Guardando subdocumento: ${titulo} (${tipo}) en ${categoria}/${subcategoria}`);
        console.log(`📌 Contexto - entity_id: ${entityId}, commitment_id: ${commitmentId}`);
        
        const { data: document, error } = await supabase
            .from('subdocumentos')
            .insert([{
                titulo,
                contenido: contenido || null,
                tipo,
                categoria,
                subcategoria,
                parent_folder_id: parent_folder_id || null,
                metadata: metadata || {},
                user_id: userId,
                entity_id: entityId || null,
                commitment_id: commitmentId || null,
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString()
            }])
            .select()
            .single();
            
        if (error) {
            console.error('❌ Error guardando subdocumento:', error);
            return res.status(500).json({ success: false, error: 'Error al guardar el subdocumento' });
        }
        
        console.log('✅ Subdocumento guardado exitosamente');
        res.json({
            success: true,
            message: 'Subdocumento guardado exitosamente',
            document
        });
        
    } catch (error) {
        console.error('❌ Error en endpoint /api/subdocuments/save:', error);
        res.status(500).json({ success: false, error: 'Error interno del servidor' });
    }
});

// Obtener subcarpetas de una subcategoría
app.get('/api/subfolders/:categoria/:subcategoria', async (req, res) => {
    try {
        const userId = getAuthenticatedUserId(req);
        const { categoria, subcategoria } = req.params;
        const { entity_id, commitment_id } = req.query;
        
        if (!userId) {
            return res.status(401).json({ success: false, error: 'Usuario no autenticado' });
        }
        
        console.log(`🔍 Obteniendo subcarpetas de ${categoria}/${subcategoria}`);
        console.log(`🔍 Contexto - entity_id: ${entity_id}, commitment_id: ${commitment_id}`);
        
        let query = supabase
            .from('subcarpetas')
            .select('*')
            .eq('categoria', categoria)
            .eq('subcategoria', subcategoria);

        // Compartir por entidad/compromiso; si no hay contexto, mantener privado por usuario
        if (entity_id && commitment_id) {
            console.log('🔍 Compartiendo subcarpetas por entity_id:', entity_id, 'commitment_id:', commitment_id);
            query = query.eq('entity_id', entity_id).eq('commitment_id', commitment_id);
        } else if (userId) {
            console.log('🔍 Sin contexto de entidad/compromiso, filtrando subcarpetas por usuario:', userId);
            query = query.eq('user_id', userId);
        }

        const { data: subfolders, error } = await query.order('created_at', { ascending: false });
            
        if (error) {
            console.error('❌ Error obteniendo subcarpetas:', error);
            return res.status(500).json({ success: false, error: 'Error al obtener las subcarpetas' });
        }
        
        console.log(`✅ ${subfolders?.length || 0} subcarpetas encontradas`);
        res.json({
            success: true,
            subfolders: subfolders || []
        });
        
    } catch (error) {
        console.error('❌ Error en endpoint /api/subfolders:', error);
        res.status(500).json({ success: false, error: 'Error interno del servidor' });
    }
});

// Eliminar subcarpeta
app.delete('/api/subfolders/delete', requireDestructive, async (req, res) => {
    try {
        const userId = getAuthenticatedUserId(req);
        const { folderId } = req.body;
        
        if (!userId) {
            return res.status(401).json({ success: false, error: 'Usuario no autenticado' });
        }
        
        if (!folderId) {
            return res.status(400).json({ success: false, error: 'Falta el ID de la carpeta' });
        }
        
        console.log(`🗑️ Eliminando subcarpeta: ${folderId}`);
        
        // Primero verificar que la carpeta pertenezca al usuario
        const { data: folder, error: fetchError } = await supabase
            .from('subcarpetas')
            .select('*')
            .eq('id', folderId)
            .eq('user_id', userId)
            .single();
            
        if (fetchError || !folder) {
            console.error('❌ Carpeta no encontrada o no pertenece al usuario:', fetchError);
            return res.status(404).json({ success: false, error: 'Carpeta no encontrada' });
        }
        
        // Eliminar documentos dentro de la carpeta
        const { error: docsDeleteError } = await supabase
            .from('subdocumentos')
            .delete()
            .eq('parent_folder_id', folderId)
            .eq('user_id', userId);
            
        if (docsDeleteError) {
            console.error('❌ Error eliminando documentos de la carpeta:', docsDeleteError);
            // Continuar con la eliminación de la carpeta aunque falle la eliminación de documentos
        }
        
        // Eliminar subcarpetas hijas
        const { data: childFolders, error: childFetchError } = await supabase
            .from('subcarpetas')
            .select('id')
            .eq('parent_folder_id', folderId)
            .eq('user_id', userId);
            
        if (!childFetchError && childFolders && childFolders.length > 0) {
            // Eliminar documentos de las subcarpetas hijas
            const childIds = childFolders.map(f => f.id);
            await supabase
                .from('subdocumentos')
                .delete()
                .in('parent_folder_id', childIds)
                .eq('user_id', userId);
                
            // Eliminar las subcarpetas hijas
            await supabase
                .from('subcarpetas')
                .delete()
                .in('parent_folder_id', folderId)
                .eq('user_id', userId);
        }
        
        // Finalmente eliminar la carpeta
        const { error: deleteError } = await supabase
            .from('subcarpetas')
            .delete()
            .eq('id', folderId)
            .eq('user_id', userId);
        
        if (deleteError) {
            console.error('❌ Error eliminando subcarpeta:', deleteError);
            return res.status(500).json({ success: false, error: 'Error al eliminar la carpeta' });
        }
        
        console.log('✅ Subcarpeta eliminada exitosamente');
        res.json({
            success: true,
            message: 'Subcarpeta eliminada exitosamente'
        });
        
    } catch (error) {
        console.error('❌ Error en endpoint /api/subfolders/delete:', error);
        res.status(500).json({ success: false, error: 'Error interno del servidor' });
    }
});

// Eliminar subdocumento
app.delete('/api/subdocuments/delete', requireDestructive, async (req, res) => {
    try {
        const userId = getAuthenticatedUserId(req);
        const { documentId } = req.body;
        
        if (!userId) {
            return res.status(401).json({ success: false, error: 'Usuario no autenticado' });
        }
        
        if (!documentId) {
            return res.status(400).json({ success: false, error: 'Falta el ID del documento' });
        }
        
        console.log(`🗑️ Eliminando subdocumento: ${documentId}`);
        
        // Primero verificar que el documento pertenezca al usuario
        const { data: document, error: fetchError } = await supabase
            .from('subdocumentos')
            .select('*')
            .eq('id', documentId)
            .eq('user_id', userId)
            .single();
            
        if (fetchError || !document) {
            console.error('❌ Documento no encontrado o no pertenece al usuario:', fetchError);
            return res.status(404).json({ success: false, error: 'Documento no encontrado' });
        }
        
        // Eliminar el documento
        const { error: deleteError } = await supabase
            .from('subdocumentos')
            .delete()
            .eq('id', documentId)
            .eq('user_id', userId);
        
        if (deleteError) {
            console.error('❌ Error eliminando subdocumento:', deleteError);
            return res.status(500).json({ success: false, error: 'Error al eliminar el documento' });
        }
        
        console.log('✅ Subdocumento eliminado exitosamente');
        res.json({
            success: true,
            message: 'Subdocumento eliminado exitosamente'
        });
        
    } catch (error) {
        console.error('❌ Error en endpoint /api/subdocuments/delete:', error);
        res.status(500).json({ success: false, error: 'Error interno del servidor' });
    }
});

// Obtener un subdocumento por ID
app.post('/api/subdocuments/get', async (req, res) => {
    try {
        const userId = getAuthenticatedUserId(req);
        const { documentId } = req.body;
        
        if (!userId) {
            return res.status(401).json({ success: false, error: 'Usuario no autenticado' });
        }
        
        if (!documentId) {
            return res.status(400).json({ success: false, error: 'Falta el ID del documento' });
        }
        
        console.log(`🔍 Obteniendo subdocumento: ${documentId}`);
        
        const { data: document, error } = await supabase
            .from('subdocumentos')
            .select('*')
            .eq('id', documentId)
            .single();
            
        if (error || !document) {
            console.error('❌ Documento no encontrado:', error);
            return res.status(404).json({ success: false, error: 'Documento no encontrado' });
        }
        
        console.log('✅ Subdocumento obtenido:', document.titulo);
        res.json({
            success: true,
            document
        });
        
    } catch (error) {
        console.error('❌ Error en endpoint /api/subdocuments/get:', error);
        res.status(500).json({ success: false, error: 'Error interno del servidor' });
    }
});

// Actualizar subdocumento
app.put('/api/subdocuments/update', async (req, res) => {
    try {
        const userId = getAuthenticatedUserId(req);
        const { documentId, titulo, contenido, metadata } = req.body;
        
        if (!userId) {
            return res.status(401).json({ success: false, error: 'Usuario no autenticado' });
        }
        
        if (!documentId || !titulo) {
            return res.status(400).json({ success: false, error: 'Faltan campos requeridos' });
        }
        
        console.log(`📝 Actualizando subdocumento: ${documentId}`);
        
        // Primero verificar que el documento exista
        // No filtramos por user_id para mantener compatibilidad con documentos antiguos
        const { data: existingDoc, error: fetchError } = await supabase
            .from('subdocumentos')
            .select('*')
            .eq('id', documentId)
            .single();
            
        if (fetchError || !existingDoc) {
            console.error('❌ Documento no encontrado:', fetchError);
            return res.status(404).json({ success: false, error: 'Documento no encontrado' });
        }
        
        // Actualizar el documento, asegurando user_id si estaba vacío
        const { data: document, error: updateError } = await supabase
            .from('subdocumentos')
            .update({
                titulo,
                contenido: contenido || existingDoc.contenido,
                metadata: metadata || existingDoc.metadata,
                user_id: existingDoc.user_id || userId,
                updated_at: new Date().toISOString()
            })
            .eq('id', documentId)
            .select()
            .single();
        
        if (updateError) {
            console.error('❌ Error actualizando subdocumento:', updateError);
            return res.status(500).json({ success: false, error: 'Error al actualizar el documento' });
        }
        
        console.log('✅ Subdocumento actualizado exitosamente:', document.titulo);
        res.json({
            success: true,
            message: 'Subdocumento actualizado exitosamente',
            document
        });
        
    } catch (error) {
        console.error('❌ Error en endpoint /api/subdocuments/update:', error);
        res.status(500).json({ success: false, error: 'Error interno del servidor' });
    }
});

// Subir archivo a subdocumentos
app.post('/api/subdocuments/upload', async (req, res) => {
    try {
        const userId = getAuthenticatedUserId(req);
        const { 
            categoria, 
            subcategoria, 
            titulo, 
            fileName, 
            fileSize, 
            fileType, 
            entityId, 
            commitmentId,
            parentFolderId,
            fileData,
            metadata: extraMetadata
        } = req.body;
        
        if (!userId) {
            return res.status(401).json({ success: false, error: 'Usuario no autenticado' });
        }
        
        if (!categoria || !subcategoria || !titulo || !fileName) {
            return res.status(400).json({ success: false, error: 'Faltan campos requeridos' });
        }
        
        console.log(`📁 Subiendo archivo: ${fileName} en ${categoria}/${subcategoria}`);
        
        // Preparar metadata con información del archivo y contexto
        const metadata = {
            ...(extraMetadata && typeof extraMetadata === 'object' ? extraMetadata : {}),
            fileName,
            fileSize,
            fileType,
            entityId: entityId || null,
            commitmentId: commitmentId || null,
            uploadDate: new Date().toISOString(),
            fileData: fileData || null // Para archivos pequeños, guardar datos base64
        };
        
        const { data: document, error } = await supabase
            .from('subdocumentos')
            .insert([{
                titulo,
                contenido: null, // Los archivos no tienen contenido textual
                tipo: 'archivo',
                categoria,
                subcategoria,
                parent_folder_id: parentFolderId || null,
                metadata,
                user_id: userId,
                entity_id: entityId || null,
                commitment_id: commitmentId || null,
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString()
            }])
            .select()
            .single();
            
        if (error) {
            console.error('❌ Error subiendo archivo:', error);
            return res.status(500).json({ success: false, error: 'Error al subir el archivo' });
        }
        
        console.log('✅ Archivo subido exitosamente');
        res.json({
            success: true,
            message: 'Archivo subido exitosamente',
            document
        });
        
    } catch (error) {
        console.error('❌ Error en endpoint /api/subdocuments/upload:', error);
        res.status(500).json({ success: false, error: 'Error interno del servidor' });
    }
});

// Obtener un subdocumento específico por ID
app.get('/api/subdocuments/document/:documentId', async (req, res) => {
    try {
        const userId = getAuthenticatedUserId(req);
        const { documentId } = req.params;
        
        console.log(`🔍 Buscando documento: ${documentId} para usuario: ${userId}`);
        
        if (!userId) {
            console.error('❌ Usuario no autenticado');
            return res.status(401).json({ success: false, error: 'Usuario no autenticado' });
        }
        
        if (!documentId) {
            console.error('❌ ID de documento no proporcionado');
            return res.status(400).json({ success: false, error: 'ID de documento requerido' });
        }
        
        const { data: document, error } = await supabase
            .from('subdocumentos')
            .select('*')
            .eq('id', documentId)
            .single();
            
        if (error) {
            console.error('❌ Error al obtener documento:', error);
            return res.status(500).json({ success: false, error: 'Error al obtener el documento' });
        }
        
        if (!document) {
            console.error('❌ Documento no encontrado en BD');
            return res.status(404).json({ success: false, error: 'Documento no encontrado' });
        }
        
        console.log(`✅ Documento encontrado:`, document);
        res.json({
            success: true,
            document: document
        });
        
    } catch (error) {
        console.error('❌ Error en endpoint /api/subdocuments/document:', error);
        res.status(500).json({ success: false, error: 'Error interno del servidor' });
    }
});

// Descargar archivo de subdocumento
app.get('/api/subdocuments/download/:documentId', async (req, res) => {
    try {
        const userId = getAuthenticatedUserId(req);
        const { documentId } = req.params;
        
        if (!userId) {
            return res.status(401).json({ success: false, error: 'Usuario no autenticado' });
        }
        
        if (!documentId) {
            return res.status(400).json({ success: false, error: 'ID de documento requerido' });
        }
        
        console.log(`🔍 Buscando documento para descarga: ${documentId} para usuario: ${userId}`);
        
        const { data: document, error } = await supabase
            .from('subdocumentos')
            .select('*')
            .eq('id', documentId)
            .single();
            
        if (error) {
            console.error('❌ Error al obtener documento para descarga:', error);
            return res.status(500).json({ success: false, error: 'Error al obtener el documento' });
        }
        
        if (!document) {
            console.error('❌ Documento no encontrado para descarga');
            return res.status(404).json({ success: false, error: 'Documento no encontrado' });
        }
        
        if (document.tipo !== 'archivo') {
            return res.status(400).json({ success: false, error: 'El documento no es un archivo' });
        }
        
        const metadata = parseMetadata(document.metadata);
        if (!metadata || !metadata.fileData) {
            console.error('❌ Datos del archivo no encontrados en metadata');
            return res.status(400).json({ success: false, error: 'Contenido del archivo no encontrado' });
        }
        
        // Para PDFs, validar que tenga el header correcto
        const fileName = metadata.fileName || 'archivo';
        const fileExtension = fileName.toLowerCase().split('.').pop();
        let fileBuffer;
        
        if (fileExtension === 'pdf') {
            try {
                console.log(`🔍 Procesando PDF descarga: ${fileName}`);
                console.log(`🔍 Base64 original longitud: ${metadata.fileData.length} caracteres`);
                console.log(`🔍 Primeros 50 caracteres del base64: ${metadata.fileData.substring(0, 50)}`);
                
                // Validar y limpiar base64 para PDFs
                const cleanBase64 = metadata.fileData.replace(/[^A-Za-z0-9+/=]/g, '');
                console.log(`🔍 Base64 limpio longitud: ${cleanBase64.length} caracteres`);
                
                if (cleanBase64.length === 0) {
                    console.error('❌ Base64 limpio está vacío');
                    return res.status(400).json({ success: false, error: 'Datos base64 inválidos' });
                }
                
                // Convertir a buffer
                fileBuffer = Buffer.from(cleanBase64, 'base64');
                console.log(`🔍 Buffer creado, tamaño: ${fileBuffer.length} bytes`);
                
                // Validar que sea un PDF válido (header %PDF)
                if (fileBuffer.length < 4) {
                    console.error('❌ Buffer demasiado pequeño para ser PDF');
                    return res.status(400).json({ success: false, error: 'Archivo PDF demasiado pequeño' });
                }
                
                const header = fileBuffer.toString('ascii', 0, 4);
                console.log(`🔍 Header del PDF: "${header}"`);
                
                if (header !== '%PDF') {
                    console.error(`❌ Archivo PDF inválido o corrupto. Header esperado: %PDF, obtenido: ${header}`);
                    return res.status(400).json({ success: false, error: 'Archivo PDF inválido o corrupto' });
                }
                
                // Validar footer del PDF (%%EOF)
                const footerStart = Math.max(0, fileBuffer.length - 10);
                const footer = fileBuffer.toString('ascii', footerStart);
                console.log(`🔍 Footer del PDF: "${footer}"`);
                
                if (!footer.includes('%%EOF')) {
                    console.warn('⚠️ PDF sin footer %%EOF, pero continuando...');
                }
                
                console.log(`✅ PDF validado exitosamente: ${fileBuffer.length} bytes`);
            } catch (error) {
                console.error('❌ Error procesando PDF:', error);
                console.error('❌ Stack trace:', error.stack);
                return res.status(400).json({ success: false, error: 'Error procesando archivo PDF' });
            }
        } else {
            // Para otros archivos, usar conversión normal
            try {
                fileBuffer = Buffer.from(metadata.fileData, 'base64');
            } catch (error) {
                console.error('❌ Error convirtiendo base64 a buffer:', error);
                return res.status(400).json({ success: false, error: 'Error decodificando archivo' });
            }
        }
        
        // Determinar Content-Type específico según el tipo de archivo
        let contentType = 'application/octet-stream';
        
        // Content-Type específicos para formatos comunes
        const contentTypes = {
            'pdf': 'application/pdf',
            'doc': 'application/msword',
            'docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'xls': 'application/vnd.ms-excel',
            'xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'ppt': 'application/vnd.ms-powerpoint',
            'pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
            'txt': 'text/plain',
            'jpg': 'image/jpeg',
            'jpeg': 'image/jpeg',
            'png': 'image/png',
            'gif': 'image/gif',
            'zip': 'application/zip',
            'rar': 'application/x-rar-compressed'
        };
        
        if (contentTypes[fileExtension]) {
            contentType = contentTypes[fileExtension];
        }
        
        // Set headers para descarga
        res.setHeader('Content-Type', contentType);
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
        res.setHeader('Content-Length', fileBuffer.length);
        
        console.log(`✅ Descargando archivo ${documentId}: ${metadata.fileName}`);
        res.send(fileBuffer);
        
    } catch (error) {
        console.error('❌ Error en endpoint /api/subdocuments/download:', error);
        res.status(500).json({ success: false, error: 'Error interno del servidor' });
    }
});

// Obtener URL del documento para el visor de PDF
app.get('/api/subdocuments/document/:documentId/download', async (req, res) => {
    try {
        const userId = getAuthenticatedUserId(req);
        const { documentId } = req.params;
        
        if (!userId) {
            return res.status(401).json({ success: false, error: 'Usuario no autenticado' });
        }
        
        if (!documentId) {
            return res.status(400).json({ success: false, error: 'ID de documento requerido' });
        }
        
        console.log(`🔍 Obteniendo URL de documento: ${documentId}`);
        
        const { data: document, error } = await supabase
            .from('subdocumentos')
            .select('*')
            .eq('id', documentId)
            .single();
            
        if (error || !document) {
            console.error('❌ Documento no encontrado:', error);
            return res.status(404).json({ success: false, error: 'Documento no encontrado' });
        }
        
        const metadata = parseMetadata(document.metadata);
        
        // Si tiene storagePath, generar URL firmada desde Storage
        if (metadata?.storagePath) {
            const { data, error: urlError } = await supabase.storage
                .from(FORM_ATTACHMENTS_BUCKET)
                .createSignedUrl(metadata.storagePath, 60 * 60); // 1 hora
            
            if (urlError || !data?.signedUrl) {
                console.error('❌ Error generando URL firmada:', urlError);
                return res.status(500).json({ success: false, error: 'Error al generar URL del archivo' });
            }
            
            return res.json({ success: true, url: data.signedUrl });
        }
        
        // Si tiene fileData (base64), servir directamente
        if (metadata?.fileData) {
            // Devolver URL al endpoint de descarga existente
            const downloadUrl = `${req.protocol}://${req.get('host')}/api/subdocuments/download/${documentId}`;
            return res.json({ success: true, url: downloadUrl });
        }
        
        return res.status(400).json({ success: false, error: 'El documento no tiene archivo asociado' });
        
    } catch (error) {
        console.error('❌ Error en endpoint /api/subdocuments/document/:id/download:', error);
        res.status(500).json({ success: false, error: 'Error interno del servidor' });
    }
});

// Obtener subdocumentos de una subcategoría
app.get('/api/subdocuments/:categoria/:subcategoria', async (req, res) => {
    try {
        const userId = getAuthenticatedUserId(req);
        const { categoria, subcategoria } = req.params;
        const { entity_id, commitment_id } = req.query;
        
        if (!userId) {
            return res.status(401).json({ success: false, error: 'Usuario no autenticado' });
        }
        
        console.log(`🔍 Obteniendo subdocumentos de ${categoria}/${subcategoria}`);
        console.log(`🔍 Contexto - entity_id: ${entity_id}, commitment_id: ${commitment_id}`);
        
        let query = supabase
            .from('subdocumentos')
            .select('*')
            .eq('categoria', categoria)
            .eq('subcategoria', subcategoria);
        
        // Compartir por entidad/compromiso; si no hay contexto, mantener privado por usuario
        if (entity_id && commitment_id) {
            console.log('🔍 Compartiendo subdocumentos por entity_id:', entity_id, 'commitment_id:', commitment_id);
            query = query.eq('entity_id', entity_id).eq('commitment_id', commitment_id);
        } else if (userId) {
            console.log('🔍 Sin contexto de entidad/compromiso, filtrando subdocumentos por usuario:', userId);
            query = query.eq('user_id', userId);
        }
        
        const { data: documents, error } = await query.order('created_at', { ascending: false });
            
        // Log para depuración - verificar created_by
        if (documents && documents.length > 0) {
            console.log('🔍 Documentos encontrados con created_by:');
            documents.forEach(doc => {
                console.log(`  - ID: ${doc.id}, created_by: ${doc.created_by}, user_id: ${doc.user_id}, entity_id: ${doc.entity_id}, commitment_id: ${doc.commitment_id}`);
            });
        }
            
        if (error) {
            console.error('❌ Error obteniendo subdocumentos:', error);
            return res.status(500).json({ success: false, error: 'Error al obtener los subdocumentos' });
        }
        
        // Enriquecer documentos con info del usuario que los subió
        if (documents && documents.length > 0) {
            const userIds = [...new Set(documents.map(d => d.user_id).filter(Boolean))];
            if (userIds.length > 0) {
                const { data: users, error: usersError } = await supabase
                    .from('users')
                    .select('id, email, full_name, raw_user_meta_data')
                    .in('id', userIds);

                if (!usersError && users) {
                    const userMap = users.reduce((map, user) => {
                        let userName = user.email || 'Usuario';
                        if (user.full_name) userName = user.full_name;
                        else if (user.raw_user_meta_data?.name) userName = user.raw_user_meta_data.name;
                        else if (user.raw_user_meta_data?.full_name) userName = user.raw_user_meta_data.full_name;
                        map[user.id] = { ...user, name: userName };
                        return map;
                    }, {});

                    documents.forEach(doc => {
                        if (doc.user_id && userMap[doc.user_id]) {
                            doc.users = userMap[doc.user_id];
                        }
                    });
                }
            }
        }

        console.log(`✅ ${documents?.length || 0} subdocumentos encontrados`);
        res.json({
            success: true,
            documents: documents || []
        });
        
    } catch (error) {
        console.error('❌ Error en endpoint /api/subdocuments:', error);
        res.status(500).json({ success: false, error: 'Error interno del servidor' });
    }
});

// Obtener todos los subdocumentos de un contexto (entity/commitment) sin filtrar por categoría/subcategoría
app.get('/api/subdocuments/context', async (req, res) => {
    try {
        const userId = getAuthenticatedUserId(req);
        const { entity_id, commitment_id, tipo } = req.query;

        if (!userId) {
            return res.status(401).json({ success: false, error: 'Usuario no autenticado' });
        }

        console.log(`🔍 Obteniendo subdocumentos por contexto - entity_id: ${entity_id}, commitment_id: ${commitment_id}, tipo: ${tipo}`);

        let query = supabase
            .from('subdocumentos')
            .select('*');

        // Filtrar por entidad/compromiso cuando estén disponibles; si no hay contexto, mantener privado por usuario
        if (entity_id) {
            console.log('🔍 Filtrando por entity_id:', entity_id);
            query = query.eq('entity_id', entity_id);
        }
        if (commitment_id !== undefined) {
            if (commitment_id === '' || commitment_id === 'null') {
                console.log('🔍 Filtrando por commitment_id NULL');
                query = query.is('commitment_id', null);
            } else {
                console.log('🔍 Filtrando por commitment_id:', commitment_id);
                query = query.eq('commitment_id', commitment_id);
            }
        }
        if (!entity_id && commitment_id === undefined && userId) {
            console.log('🔍 Sin contexto de entidad/compromiso, filtrando subdocumentos por usuario:', userId);
            query = query.eq('user_id', userId);
        }

        if (tipo) {
            query = query.eq('tipo', tipo);
        }

        const { data: documents, error } = await query.order('created_at', { ascending: false });

        if (error) {
            console.error('❌ Error obteniendo subdocumentos por contexto:', error);
            return res.status(500).json({ success: false, error: 'Error al obtener los subdocumentos' });
        }

        // Enriquecer documentos con info del usuario que los subió
        if (documents && documents.length > 0) {
            const userIds = [...new Set(documents.map(d => d.user_id).filter(Boolean))];
            if (userIds.length > 0) {
                const { data: users, error: usersError } = await supabase
                    .from('users')
                    .select('id, email, full_name, raw_user_meta_data')
                    .in('id', userIds);

                if (!usersError && users) {
                    const userMap = users.reduce((map, user) => {
                        let userName = user.email || 'Usuario';
                        if (user.full_name) userName = user.full_name;
                        else if (user.raw_user_meta_data?.name) userName = user.raw_user_meta_data.name;
                        else if (user.raw_user_meta_data?.full_name) userName = user.raw_user_meta_data.full_name;
                        map[user.id] = { ...user, name: userName };
                        return map;
                    }, {});

                    documents.forEach(doc => {
                        if (doc.user_id && userMap[doc.user_id]) {
                            doc.users = userMap[doc.user_id];
                        }
                    });
                }
            }
        }

        console.log(`✅ ${documents?.length || 0} subdocumentos encontrados por contexto`);
        res.json({
            success: true,
            documents: documents || []
        });

    } catch (error) {
        console.error('❌ Error en endpoint /api/subdocuments/context:', error);
        res.status(500).json({ success: false, error: 'Error interno del servidor' });
    }
});

// Descargar archivo de subdocumento
app.get('/api/subdocuments/download/:documentId', async (req, res) => {
    try {
        const userId = getAuthenticatedUserId(req);
        const { documentId } = req.params;
        
        if (!userId) {
            return res.status(401).json({ success: false, error: 'Usuario no autenticado' });
        }
        
        if (!documentId) {
            return res.status(400).json({ success: false, error: 'ID de documento requerido' });
        }
        
        const { data: document, error } = await supabase
            .from('subdocumentos')
            .select('*')
            .eq('id', documentId)
            .single();
            
        if (error) {
            console.error('❌ Error al obtener documento para descarga:', error);
            return res.status(500).json({ success: false, error: 'Error al obtener el documento' });
        }
        
        if (!document) {
            return res.status(404).json({ success: false, error: 'Documento no encontrado' });
        }
        
        if (document.tipo !== 'archivo') {
            return res.status(400).json({ success: false, error: 'El documento no es un archivo' });
        }
        
        const metadata = parseMetadata(document.metadata);
        if (!metadata || !metadata.fileData) {
            return res.status(400).json({ success: false, error: 'Contenido del archivo no encontrado' });
        }
        
        // Validar integridad de los datos base64
        if (!metadata.fileData || typeof metadata.fileData !== 'string') {
            console.error('❌ Datos base64 inválidos');
            return res.status(400).json({ success: false, error: 'Datos del archivo corruptos' });
        }
        
        // Para PDFs, validar que tenga el header correcto
        const fileExtension = (metadata.fileName || 'archivo').toLowerCase().split('.').pop();
        let fileBuffer;
        
        if (fileExtension === 'pdf') {
            try {
                console.log(`🔍 Procesando PDF descarga: ${fileName}`);
                console.log(`🔍 Base64 original longitud: ${metadata.fileData.length} caracteres`);
                console.log(`🔍 Primeros 50 caracteres del base64: ${metadata.fileData.substring(0, 50)}`);
                
                // Validar y limpiar base64 para PDFs
                const cleanBase64 = metadata.fileData.replace(/[^A-Za-z0-9+/=]/g, '');
                console.log(`🔍 Base64 limpio longitud: ${cleanBase64.length} caracteres`);
                
                if (cleanBase64.length === 0) {
                    console.error('❌ Base64 limpio está vacío');
                    return res.status(400).json({ success: false, error: 'Datos base64 inválidos' });
                }
                
                // Convertir a buffer
                fileBuffer = Buffer.from(cleanBase64, 'base64');
                console.log(`🔍 Buffer creado, tamaño: ${fileBuffer.length} bytes`);
                
                // Validar que sea un PDF válido (header %PDF)
                if (fileBuffer.length < 4) {
                    console.error('❌ Buffer demasiado pequeño para ser PDF');
                    return res.status(400).json({ success: false, error: 'Archivo PDF demasiado pequeño' });
                }
                
                const header = fileBuffer.toString('ascii', 0, 4);
                console.log(`🔍 Header del PDF: "${header}"`);
                
                if (header !== '%PDF') {
                    console.error(`❌ Archivo PDF inválido o corrupto. Header esperado: %PDF, obtenido: ${header}`);
                    return res.status(400).json({ success: false, error: 'Archivo PDF inválido o corrupto' });
                }
                
                // Validar footer del PDF (%%EOF)
                const footerStart = Math.max(0, fileBuffer.length - 10);
                const footer = fileBuffer.toString('ascii', footerStart);
                console.log(`🔍 Footer del PDF: "${footer}"`);
                
                if (!footer.includes('%%EOF')) {
                    console.warn('⚠️ PDF sin footer %%EOF, pero continuando...');
                }
                
                console.log(`✅ PDF validado exitosamente: ${fileBuffer.length} bytes`);
            } catch (error) {
                console.error('❌ Error procesando PDF:', error);
                console.error('❌ Stack trace:', error.stack);
                return res.status(400).json({ success: false, error: 'Error procesando archivo PDF' });
            }
        } else {
            // Para otros archivos, usar conversión normal
            try {
                fileBuffer = Buffer.from(metadata.fileData, 'base64');
            } catch (error) {
                console.error('❌ Error convirtiendo base64 a buffer:', error);
                return res.status(400).json({ success: false, error: 'Error decodificando archivo' });
            }
        }
        
        // Determinar Content-Type específico según el tipo de archivo
        let contentType = 'application/octet-stream';
        const fileName = metadata.fileName || 'archivo';
        
        // Content-Type específicos para formatos comunes
        const contentTypes = {
            'pdf': 'application/pdf',
            'doc': 'application/msword',
            'docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'xls': 'application/vnd.ms-excel',
            'xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'ppt': 'application/vnd.ms-powerpoint',
            'pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
            'txt': 'text/plain',
            'jpg': 'image/jpeg',
            'jpeg': 'image/jpeg',
            'png': 'image/png',
            'gif': 'image/gif',
            'zip': 'application/zip',
            'rar': 'application/x-rar-compressed'
        };
        
        if (contentTypes[fileExtension]) {
            contentType = contentTypes[fileExtension];
        }
        
        // Set headers para descarga
        res.setHeader('Content-Type', contentType);
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
        res.setHeader('Content-Length', fileBuffer.length);
        
        console.log(`✅ Descargando archivo ${documentId}: ${metadata.fileName}`);
        res.send(fileBuffer);
        
    } catch (error) {
        console.error('❌ Error en endpoint /api/subdocuments/download:', error);
        res.status(500).json({ success: false, error: 'Error interno del servidor' });
    }
});

// Actualizar subdocumento por ID
app.put('/api/subdocuments/:documentId', async (req, res) => {
    try {
        const userId = getAuthenticatedUserId(req);
        const { documentId } = req.params;
        const { titulo, contenido, metadata } = req.body;
        
        if (!userId) {
            return res.status(401).json({ success: false, error: 'Usuario no autenticado' });
        }
        
        if (!documentId) {
            return res.status(400).json({ success: false, error: 'ID de documento requerido' });
        }
        
        // Verificar que el documento existe y pertenece al usuario
        const { data: existingDoc, error: checkError } = await supabase
            .from('subdocumentos')
            .select('*')
            .eq('id', documentId)
            .eq('user_id', userId)
            .single();
            
        if (checkError || !existingDoc) {
            return res.status(404).json({ success: false, error: 'Documento no encontrado' });
        }
        
        // Preparar datos de actualización
        const updateData = {
            updated_at: new Date().toISOString()
        };
        
        if (titulo !== undefined) updateData.titulo = titulo;
        if (contenido !== undefined) updateData.contenido = contenido;
        if (metadata !== undefined) updateData.metadata = typeof metadata === 'string' ? metadata : JSON.stringify(metadata);
        
        const { data: document, error } = await supabase
            .from('subdocumentos')
            .update(updateData)
            .eq('id', documentId)
            .eq('user_id', userId)
            .select()
            .single();
            
        if (error) {
            console.error('❌ Error al actualizar documento:', error);
            return res.status(500).json({ success: false, error: 'Error al actualizar el documento' });
        }
        
        console.log(`✅ Documento ${documentId} actualizado`);
        res.json({
            success: true,
            document: document
        });
        
    } catch (error) {
        console.error('❌ Error en endpoint /api/subdocuments PUT:', error);
        res.status(500).json({ success: false, error: 'Error interno del servidor' });
    }
});

// Eliminar subdocumento por ID
app.delete('/api/subdocuments/:documentId', requireDestructive, async (req, res) => {
    try {
        const userId = getAuthenticatedUserId(req);
        const { documentId } = req.params;
        
        if (!userId) {
            return res.status(401).json({ success: false, error: 'Usuario no autenticado' });
        }
        
        if (!documentId) {
            return res.status(400).json({ success: false, error: 'ID de documento requerido' });
        }
        
        // Verificar que el documento existe y pertenece al usuario
        const { data: existingDoc, error: checkError } = await supabase
            .from('subdocumentos')
            .select('*')
            .eq('id', documentId)
            .eq('user_id', userId)
            .single();
            
        if (checkError || !existingDoc) {
            return res.status(404).json({ success: false, error: 'Documento no encontrado' });
        }
        
        // Eliminar el documento
        const { error } = await supabase
            .from('subdocumentos')
            .delete()
            .eq('id', documentId)
            .eq('user_id', userId);
            
        if (error) {
            console.error('❌ Error al eliminar documento:', error);
            return res.status(500).json({ success: false, error: 'Error al eliminar el documento' });
        }
        
        console.log(`✅ Documento ${documentId} eliminado`);
        res.json({
            success: true,
            message: 'Documento eliminado correctamente'
        });
        
    } catch (error) {
        console.error('❌ Error en endpoint /api/subdocuments DELETE:', error);
        res.status(500).json({ success: false, error: 'Error interno del servidor' });
    }
});

// Obtener información de usuario por ID
app.get('/api/users/id/:userId', async (req, res) => {
    try {
        const { userId } = req.params;
        
        console.log(`🔍 Buscando usuario por ID: ${userId}`);
        
        if (!userId) {
            return res.status(400).json({ success: false, error: 'ID de usuario requerido' });
        }
        
        // Intentar primero con la tabla users
        console.log(`🌐 Consultando tabla 'users' para ID: ${userId}`);
        const { data: user, error } = await supabase
            .from('users')
            .select('id, email, full_name, nombre')
            .eq('id', userId)
            .single();
            
        console.log(`📋 Resultado de consulta users:`, { user, error });
            
        console.log(`📋 Resultado de consulta por ID:`, { user, error });
            
        if (error) {
            console.error('❌ Error al obtener usuario:', error);
            return res.status(500).json({ success: false, error: 'Error al obtener el usuario' });
        }
        
        if (!user) {
            return res.status(404).json({ success: false, error: 'Usuario no encontrado' });
        }
        
        // Formatear nombre del usuario
        const userName = user.full_name || user.nombre || user.email || 'Usuario desconocido';
        
        console.log(`✅ Usuario ${userId} encontrado: ${userName}`);
        res.json({
            success: true,
            user: {
                id: user.id,
                name: userName,
                email: user.email
            }
        });
        
    } catch (error) {
        console.error('❌ Error en endpoint /api/users:', error);
        res.status(500).json({ success: false, error: 'Error interno del servidor' });
    }
});

// ============================================
// ENDPOINTS PARA FORMULARIOS
// ============================================

// Guardar formulario (con upsert - inserta o actualiza si existe)
app.post('/api/formularios/save', async (req, res) => {
    try {
        console.log('=== INICIO POST /api/formularios/save ===');
        const userId = getAuthenticatedUserId(req);
        const { 
            form_id, 
            form_title, 
            form_data, 
            subdocument_id, 
            metadata,
            entity_id = null,
            commitment_id = null,
            id // ID opcional para actualizar un registro existente
        } = req.body;
        
        console.log('📥 Body recibido:', { form_id, form_title, subdocument_id, entity_id, commitment_id, id });
        
        if (!userId) {
            return res.status(401).json({ success: false, error: 'Usuario no autenticado' });
        }
        
        if (!form_id || !form_title || !form_data) {
            return res.status(400).json({ success: false, error: 'Faltan campos requeridos: form_id, form_title, form_data' });
        }
        
        // Validar que entity_id sea un UUID válido, si no, guardarlo como null
        let validEntityId = null;
        if (entity_id) {
            const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
            if (uuidRegex.test(entity_id)) {
                validEntityId = entity_id;
            } else {
                console.log('⚠️ entity_id no es un UUID válido en formulario, guardando como null:', entity_id);
            }
        }

        // Validar que commitment_id sea un UUID válido, si no, guardarlo como null
        let validCommitmentId = null;
        if (commitment_id) {
            const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
            if (uuidRegex.test(commitment_id)) {
                validCommitmentId = commitment_id;
            } else {
                console.log('⚠️ commitment_id no es un UUID válido en formulario, guardando como null:', commitment_id);
            }
        }

        const payload = {
            form_id,
            form_title,
            form_data: form_data,
            subdocument_id: subdocument_id || null,
            created_by: userId,
            entity_id: validEntityId,
            commitment_id: validCommitmentId,
            updated_at: new Date().toISOString()
        };

        // Si se proporciona un ID, actualizamos ese registro específico
        if (id) {
            console.log('🔄 Actualizando formulario existente con ID:', id);
            const { data: formulario, error } = await supabase
                .from('form_responses')
                .update(payload)
                .eq('id', id)
                .select()
                .single();
                
            if (error) {
                console.error('❌ Error actualizando formulario:', error);
                return res.status(500).json({ success: false, error: 'Error al actualizar el formulario' });
            }
            
            console.log('✅ Formulario actualizado exitosamente');
            res.json({
                success: true,
                message: 'Formulario actualizado exitosamente',
                formulario,
                action: 'update'
            });
        } else {
            // Si no hay ID, buscamos si existe un registro con el mismo contexto
            console.log('🔍 Buscando formulario existente con contexto:', { form_id, subdocument_id, validEntityId, validCommitmentId });
            
            let query = supabase
                .from('form_responses')
                .select('id')
                .eq('form_id', form_id)
                .eq('created_by', userId);
            
            if (subdocument_id) {
                query = query.eq('subdocument_id', subdocument_id);
            } else {
                query = query.is('subdocument_id', null);
            }
            
            if (validEntityId) {
                query = query.eq('entity_id', validEntityId);
            }
            
            if (validCommitmentId) {
                query = query.eq('commitment_id', validCommitmentId);
            }
            
            const { data: existingForm } = await query.maybeSingle();
            
            if (existingForm) {
                // Si existe, actualizamos
                console.log('🔄 Formulario existente encontrado, actualizando ID:', existingForm.id);
                const { data: formulario, error } = await supabase
                    .from('form_responses')
                    .update(payload)
                    .eq('id', existingForm.id)
                    .select()
                    .single();
                    
                if (error) {
                    console.error('❌ Error actualizando formulario existente:', error);
                    return res.status(500).json({ success: false, error: 'Error al actualizar el formulario' });
                }
                
                console.log('✅ Formulario actualizado exitosamente');
                res.json({
                    success: true,
                    message: 'Formulario actualizado exitosamente',
                    formulario,
                    action: 'update'
                });
            } else {
                // Si no existe, insertamos nuevo
                console.log('🆕 No existe formulario, creando nuevo registro');
                payload.created_at = new Date().toISOString();
                
                const { data: formulario, error } = await supabase
                    .from('form_responses')
                    .insert([payload])
                    .select()
                    .single();
                    
                if (error) {
                    console.error('❌ Error creando nuevo formulario:', error);
                    return res.status(500).json({ success: false, error: 'Error al crear el formulario' });
                }
                
                console.log('✅ Formulario creado exitosamente');
                res.json({
                    success: true,
                    message: 'Formulario creado exitosamente',
                    formulario,
                    action: 'insert'
                });
            }
        }
        
    } catch (error) {
        console.error('❌ Error en endpoint /api/formularios/save:', error);
        res.status(500).json({ success: false, error: 'Error interno del servidor' });
    }
});

// Obtener formularios (por ID o todos los del contexto)
app.post('/api/formularios/get', async (req, res) => {
    try {
        const userId = getAuthenticatedUserId(req);
        const {
            form_id,
            subdocument_id,
            entity_id = null,
            commitment_id = null,
            view_all = false,
            multiple = false
        } = req.body;
        
        if (!userId) {
            return res.status(401).json({ success: false, error: 'Usuario no autenticado' });
        }
        
        let query = supabase
            .from('form_responses')
            .select('*');
        
        if (!view_all) {
            // Comportamiento opción A:
            // - Si HAY contexto de entidad/compromiso, no filtramos por created_by
            //   para que todos los usuarios vean las mismas respuestas de ese contexto.
            // - Si NO hay contexto (sin entity_id y sin commitment_id), mantenemos
            //   los formularios privados por usuario.
            if (!entity_id && !commitment_id) {
                query = query.eq('created_by', userId);
            }
        }
            
        if (form_id) {
            query = query.eq('form_id', form_id);
        }
        
        if (entity_id) {
            // Validar que entity_id sea un UUID válido antes de filtrar
            const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
            if (uuidRegex.test(entity_id)) {
                query = query.eq('entity_id', entity_id);
            } else {
                console.log('⚠️ entity_id no es un UUID válido en get formularios, omitiendo filtro:', entity_id);
            }
        }
        
        if (commitment_id) {
            // Validar que commitment_id sea un UUID válido antes de filtrar
            const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
            if (uuidRegex.test(commitment_id)) {
                query = query.eq('commitment_id', commitment_id);
            } else {
                console.log('⚠️ commitment_id no es un UUID válido en get formularios, omitiendo filtro:', commitment_id);
            }
        }
            
        if (subdocument_id) {
            query = query.eq('subdocument_id', subdocument_id);
        }
        
        // Si viene form_id, regresamos solo el último (salvo multiple=true,
        // que devuelve todas las filas — útil para combinar aprobaciones de
        // varios usuarios que guardaron en registros distintos)
        const returnSingle = form_id && !multiple;
        const { data, error } = returnSingle
            ? await query.order('created_at', { ascending: false }).limit(1).single()
            : await query.order('created_at', { ascending: false });

        if (error && error.code !== 'PGRST116') { // PGRST116 = no rows found
            console.error('❌ Error obteniendo formularios:', error);
            return res.status(500).json({ success: false, error: 'Error al obtener el formulario' });
        }

        if (returnSingle) {
            console.log(data ? '✅ Formulario encontrado' : 'ℹ️ No se encontró formulario');
            return res.json({ success: true, formulario: data || null });
        }

        console.log(`✅ Formularios encontrados: ${(data || []).length}`);
        return res.json({ success: true, formularios: data || [] });
        
    } catch (error) {
        console.error('❌ Error en endpoint /api/formularios/get:', error);
        res.status(500).json({ success: false, error: 'Error interno del servidor' });
    }
});

// Listar todos los formularios del usuario
app.get('/api/formularios/list', async (req, res) => {
    try {
        const userId = getAuthenticatedUserId(req);
        const { entity_id, commitment_id, form_id_prefix } = req.query;

        if (!userId) {
            return res.status(401).json({ success: false, error: 'Usuario no autenticado' });
        }

        console.log(`🔍 Listando formularios del usuario: ${userId}, entity_id: ${entity_id}, commitment_id: ${commitment_id}, form_id_prefix: ${form_id_prefix}`);

        let query = supabase
            .from('form_responses')
            .select('*');

        // Filtrar por entidad/compromiso cuando estén disponibles; si no hay contexto, mantener privado por usuario
        if (entity_id) {
            query = query.eq('entity_id', entity_id);
        }
        if (commitment_id !== undefined) {
            if (commitment_id === '' || commitment_id === 'null') {
                query = query.is('commitment_id', null);
            } else {
                query = query.eq('commitment_id', commitment_id);
            }
        }
        if (!entity_id && commitment_id === undefined) {
            query = query.eq('created_by', userId);
        }

        if (form_id_prefix) {
            query = query.like('form_id', `${form_id_prefix}%`);
        }

        const { data: formularios, error } = await query.order('created_at', { ascending: false });
            
        if (error) {
            console.error('❌ Error listando formularios:', error);
            return res.status(500).json({ success: false, error: 'Error al listar los formularios' });
        }
        
        console.log(`✅ ${formularios?.length || 0} formularios encontrados`);
        res.json({
            success: true,
            formularios: formularios || []
        });
        
    } catch (error) {
        console.error('❌ Error en endpoint /api/formularios/list:', error);
        res.status(500).json({ success: false, error: 'Error interno del servidor' });
    }
});

// Eliminar formulario por form_id y contexto (usado para quitar vínculos de documentos)
app.post('/api/formularios/delete', async (req, res) => {
    try {
        const userId = getAuthenticatedUserId(req);
        const { form_id, entity_id = null, commitment_id = null } = req.body;

        if (!userId) {
            return res.status(401).json({ success: false, error: 'Usuario no autenticado' });
        }

        if (!form_id) {
            return res.status(400).json({ success: false, error: 'form_id requerido' });
        }

        console.log(`🗑️ Eliminando formulario ${form_id} para entity_id: ${entity_id}, commitment_id: ${commitment_id}`);

        let query = supabase
            .from('form_responses')
            .delete()
            .eq('form_id', form_id);

        if (entity_id) {
            query = query.eq('entity_id', entity_id);
        }
        if (commitment_id === '' || commitment_id === 'null' || commitment_id === null) {
            query = query.is('commitment_id', null);
        } else {
            query = query.eq('commitment_id', commitment_id);
        }

        const { error } = await query;

        if (error) {
            console.error('❌ Error eliminando formulario:', error);
            return res.status(500).json({ success: false, error: 'Error al eliminar el formulario' });
        }

        console.log('✅ Formulario eliminado correctamente');
        res.json({ success: true, message: 'Formulario eliminado correctamente' });

    } catch (error) {
        console.error('❌ Error en endpoint /api/formularios/delete:', error);
        res.status(500).json({ success: false, error: 'Error interno del servidor' });
    }
});

// Guardar aprobación de formulario (por sección)
app.post('/api/formularios/approval', async (req, res) => {
    try {
        console.log('=== INICIO POST /api/formularios/approval ===');
        console.log('📥 Body recibido:', JSON.stringify(req.body, null, 2));
        console.log('📥 Headers:', {
            'content-type': req.headers['content-type']
        });

        const userId = getAuthenticatedUserId(req);
        const {
            form_response_id,
            form_id,
            entity_id,
            commitment_id,
            section, // Sección específica del formulario (ej: 'estimacion-contable', 'integridad-libro-mayor')
            status,
            comments,
            user_name,
            role,
            view_all = false
        } = req.body;

        console.log('🔍 Datos extraídos:', {
            userId,
            form_response_id,
            form_id,
            entity_id,
            commitment_id,
            section,
            status,
            user_name,
            role
        });

        if (!userId) {
            console.error('❌ Usuario no autenticado');
            return res.status(401).json({ success: false, error: 'Usuario no autenticado' });
        }

        if (!status) {
            console.error('❌ Falta campo status');
            return res.status(400).json({ success: false, error: 'Falta el campo requerido: status' });
        }

        if (!section) {
            console.error('❌ Falta campo section');
            return res.status(400).json({ success: false, error: 'Falta el campo requerido: section' });
        }

        let resolvedFormResponseId = form_response_id;
        let targetFormId = form_id || section;

        // Si no hay form_response_id, buscar/crear por form_id + entity + commitment (+ usuario si no es vista compartida)
        if (!resolvedFormResponseId) {
            const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
            let query = supabase
                .from('form_responses')
                .select('id')
                .eq('form_id', targetFormId);

            if (!view_all) {
                query = query.eq('created_by', userId);
            }

            if (entity_id && uuidRegex.test(entity_id)) {
                query = query.eq('entity_id', entity_id);
            }
            if (commitment_id && uuidRegex.test(commitment_id)) {
                query = query.eq('commitment_id', commitment_id);
            }

            const { data: existing, error: findError } = await query.maybeSingle();

            if (findError) {
                console.error('❌ Error buscando formulario:', findError);
                return res.status(500).json({ success: false, error: 'Error buscando formulario', details: findError.message });
            }

            if (existing?.id) {
                resolvedFormResponseId = existing.id;
            } else {
                console.log('🆕 No existe formulario, creando nuevo registro para aprobación:', { targetFormId, entity_id, commitment_id });
                const newPayload = {
                    form_id: targetFormId,
                    form_title: `Formulario ${targetFormId}`,
                    form_data: {},
                    created_by: userId,
                    entity_id: (entity_id && uuidRegex.test(entity_id)) ? entity_id : null,
                    commitment_id: (commitment_id && uuidRegex.test(commitment_id)) ? commitment_id : null,
                    created_at: new Date().toISOString(),
                    updated_at: new Date().toISOString()
                };

                const { data: newForm, error: createError } = await supabase
                    .from('form_responses')
                    .insert([newPayload])
                    .select()
                    .single();

                if (createError) {
                    console.error('❌ Error creando formulario para aprobación:', createError);
                    return res.status(500).json({ success: false, error: 'Error creando formulario para aprobación', details: createError.message });
                }

                resolvedFormResponseId = newForm.id;
            }
        }

        // Validar que el status sea válido
        const validStatuses = ['approved', 'rejected', 'pending', 'review'];
        if (!validStatuses.includes(status)) {
            console.error('❌ Status no válido:', status);
            return res.status(400).json({ success: false, error: 'Status no válido. Debe ser: approved, rejected, pending, review' });
        }

        console.log('📝 Guardando aprobación:', { form_response_id: resolvedFormResponseId, section, status, userId, user_name, role });

        // Obtener el formulario actual
        console.log('🔍 Buscando formulario con ID:', resolvedFormResponseId);
        const { data: currentForm, error: fetchError } = await supabase
            .from('form_responses')
            .select('*')
            .eq('id', resolvedFormResponseId)
            .single();

        if (fetchError) {
            console.error('❌ Error obteniendo formulario:', fetchError);
            console.error('❌ Detalles del error:', {
                code: fetchError.code,
                message: fetchError.message,
                details: fetchError.details
            });
            return res.status(404).json({ success: false, error: 'Formulario no encontrado', details: fetchError.message });
        }

        if (!currentForm) {
            console.error('❌ Formulario no encontrado con ID:', resolvedFormResponseId);
            return res.status(404).json({ success: false, error: 'Formulario no encontrado' });
        }

        console.log('✅ Formulario encontrado:', {
            id: currentForm.id,
            form_id: currentForm.form_id,
            current_approvals: currentForm.approvals
        });

        // Obtener approvals actuales o inicializar objeto por secciones
        const currentApprovals = currentForm.approvals || {};
        console.log('🔍 currentApprovals antes de modificar:', JSON.stringify(currentApprovals, null, 2));

        const sectionsApprovals = currentApprovals.sections || {};
        console.log('🔍 sectionsApprovals:', JSON.stringify(sectionsApprovals, null, 2));

        // Obtener aprobaciones de la sección específica o inicializar array
        const sectionApprovals = sectionsApprovals[section] || [];
        console.log('🔍 sectionApprovals para sección', section, ':', JSON.stringify(sectionApprovals, null, 2));

        // Reglas para etapas de "Revisado por": hasta 2 aprobadores distintos
        // por etapa, sin duplicar usuario, la final requiere preliminar, y
        // solo roles de revisión (auditor / auditor_senior / admin).
        const REVIEWED_STAGE_RE = /^reviewed-by-(preliminar|final)$/;
        if (REVIEWED_STAGE_RE.test(section)) {
            const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
            const entityUuid = (entity_id && uuidRe.test(entity_id)) ? entity_id : null;
            const commitmentUuid = (commitment_id && uuidRe.test(commitment_id)) ? commitment_id : null;

            // Camino garantizado: función SQL con lock transaccional que
            // serializa aprobaciones concurrentes de la misma etapa
            // (approve_reviewed_stage en Supabase). Si la función aún no
            // existe, cae al chequeo best-effort de más abajo.
            const { data: rpcResult, error: rpcError } = await supabase.rpc('approve_reviewed_stage', {
                p_form_id: targetFormId,
                p_entity_id: entityUuid,
                p_commitment_id: commitmentUuid,
                p_section: section,
                p_user_id: userId,
                p_user_name: user_name || 'Usuario',
                p_role: role || 'auditor',
                p_status: status,
                p_comments: comments || ''
            });

            if (!rpcError && rpcResult) {
                if (rpcResult.success) {
                    console.log('✅ Aprobación guardada vía RPC (con lock):', section);
                    return res.json({
                        success: true,
                        message: rpcResult.message || 'Aprobación guardada exitosamente',
                        approval: rpcResult.approval,
                        section: section
                    });
                }
                console.log('⛔ RPC rechazó aprobación:', rpcResult.error);
                return res.status(409).json({ success: false, error: rpcResult.error });
            }

            const fnMissing = rpcError && (
                rpcError.code === 'PGRST202' ||
                /could not find|not find the function/i.test(rpcError.message || '')
            );
            if (rpcError && !fnMissing) {
                console.error('❌ Error en RPC approve_reviewed_stage:', rpcError);
                return res.status(500).json({ success: false, error: 'Error al guardar la aprobación' });
            }

            // ---- Fallback sin lock (la función aún no está desplegada) ----
            // Las aprobaciones de usuarios distintos pueden estar en filas
            // separadas (cada uno guarda en su created_by), así que se
            // agregan todas las filas del contexto form_id+entidad+compromiso.
            let rowsQuery = supabase
                .from('form_responses')
                .select('approvals')
                .eq('form_id', targetFormId);
            if (entityUuid) rowsQuery = rowsQuery.eq('entity_id', entityUuid);
            if (commitmentUuid) rowsQuery = rowsQuery.eq('commitment_id', commitmentUuid);

            const { data: contextRows } = await rowsQuery;
            const aggregate = sec => (contextRows || []).flatMap(r => {
                const e = r?.approvals?.sections?.[sec];
                return Array.isArray(e) ? e : (e ? [e] : []);
            });
            const existingInStage = aggregate(section);

            if (existingInStage.some(a => a.user_id === userId)) {
                return res.status(409).json({ success: false, error: 'Ya registraste una aprobación en esta etapa' });
            }
            if (existingInStage.length >= 2) {
                return res.status(409).json({ success: false, error: 'Esta etapa ya tiene 2 aprobadores' });
            }
            if (section === 'reviewed-by-final' && aggregate('reviewed-by-preliminar').length === 0) {
                return res.status(409).json({ success: false, error: 'Primero debe completarse la revisión preliminar' });
            }

            // Rol autoritativo desde la tabla de usuarios (el campo `role`
            // del body lo envía el cliente y podría estar alterado).
            const { data: userRow } = await supabase
                .from('users')
                .select('role')
                .eq('id', userId)
                .maybeSingle();
            const userRole = (userRow?.role || '').toString().toLowerCase();
            if (userRole && !['auditor', 'auditor_senior', 'admin'].includes(userRole)) {
                return res.status(403).json({ success: false, error: 'Tu rol no puede aprobar la revisión (se requiere auditor o auditor senior)' });
            }
        }

        // Crear nueva aprobación
        const newApproval = {
            user_id: userId,
            user_name: user_name || 'Usuario',
            role: role || 'auditor',
            status: status,
            timestamp: new Date().toISOString(),
            comments: comments || ''
        };

        console.log('📝 Nueva aprobación a agregar:', JSON.stringify(newApproval, null, 2));

        // Agregar nueva aprobación al array de la sección
        sectionApprovals.push(newApproval);
        console.log('📝 sectionApprovals después de push:', JSON.stringify(sectionApprovals, null, 2));

        // Construir objeto approvals completo
        const newApprovals = {
            sections: {
                ...sectionsApprovals,
                [section]: sectionApprovals
            },
            last_updated: new Date().toISOString(),
            last_status: status,
            last_section: section
        };

        console.log('📝 newApprovals a guardar:', JSON.stringify(newApprovals, null, 2));

        // Actualizar approvals en la base de datos con estructura por secciones
        console.log('💾 Actualizando formulario en BD...');
        const { data: updatedForm, error: updateError } = await supabase
            .from('form_responses')
            .update({
                approvals: newApprovals,
                updated_at: new Date().toISOString()
            })
            .eq('id', resolvedFormResponseId)
            .select()
            .single();

        if (updateError) {
            console.error('❌ Error actualizando aprobación:', updateError);
            console.error('❌ Detalles del error:', {
                code: updateError.code,
                message: updateError.message,
                details: updateError.details,
                hint: updateError.hint
            });
            return res.status(500).json({ 
                success: false, 
                error: 'Error al guardar la aprobación',
                details: updateError.message 
            });
        }

        console.log('✅ Aprobación guardada exitosamente para sección:', section);
        console.log('✅ Formulario actualizado:', {
            id: updatedForm.id,
            approvals: updatedForm.approvals
        });

        res.json({
            success: true,
            message: 'Aprobación guardada exitosamente',
            approval: newApproval,
            section: section,
            formulario: updatedForm
        });

    } catch (error) {
        console.error('❌ Error en endpoint /api/formularios/approval:', error);
        console.error('❌ Stack trace:', error.stack);
        res.status(500).json({ 
            success: false, 
            error: 'Error interno del servidor',
            details: error.message 
        });
    }
});

// Quitar / deshacer aprobación de una sección
app.post('/api/formularios/approval/remove', async (req, res) => {
    try {
        console.log('=== INICIO POST /api/formularios/approval/remove ===');
        console.log('📥 Body recibido:', JSON.stringify(req.body, null, 2));

        const userId = getAuthenticatedUserId(req);
        const {
            form_response_id,
            form_id,
            entity_id,
            commitment_id,
            section,
            view_all = false
        } = req.body;

        if (!userId) {
            console.error('❌ Usuario no autenticado');
            return res.status(401).json({ success: false, error: 'Usuario no autenticado' });
        }

        if (!section) {
            console.error('❌ Falta campo section');
            return res.status(400).json({ success: false, error: 'Falta el campo requerido: section' });
        }

        let resolvedFormResponseId = form_response_id;
        let targetFormId = form_id || section;

        const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

        if (!resolvedFormResponseId) {
            let query = supabase
                .from('form_responses')
                .select('id')
                .eq('form_id', targetFormId);

            if (!view_all) {
                query = query.eq('created_by', userId);
            }

            if (entity_id && uuidRegex.test(entity_id)) {
                query = query.eq('entity_id', entity_id);
            }
            if (commitment_id && uuidRegex.test(commitment_id)) {
                query = query.eq('commitment_id', commitment_id);
            }

            const { data: existing, error: findError } = await query.maybeSingle();

            if (findError) {
                console.error('❌ Error buscando formulario:', findError);
                return res.status(500).json({ success: false, error: 'Error buscando formulario', details: findError.message });
            }

            if (existing?.id) {
                resolvedFormResponseId = existing.id;
            } else {
                console.log('ℹ️ No existe formulario para quitar aprobación:', { targetFormId, entity_id, commitment_id });
                return res.status(404).json({ success: false, error: 'No se encontró el formulario para quitar la aprobación' });
            }
        }

        // Obtener el formulario actual
        console.log('🔍 Buscando formulario con ID:', resolvedFormResponseId);
        const { data: currentForm, error: fetchError } = await supabase
            .from('form_responses')
            .select('*')
            .eq('id', resolvedFormResponseId)
            .single();

        if (fetchError || !currentForm) {
            console.error('❌ Error obteniendo formulario:', fetchError);
            return res.status(404).json({ success: false, error: 'Formulario no encontrado' });
        }

        const currentApprovals = currentForm.approvals || {};
        const sectionsApprovals = currentApprovals.sections || {};
        const sectionApprovals = sectionsApprovals[section] || [];

        // Eliminar la aprobación del usuario actual en esa sección
        const updatedSectionApprovals = sectionApprovals.filter(a => a.user_id !== userId);

        const newSections = { ...sectionsApprovals };
        if (updatedSectionApprovals.length > 0) {
            newSections[section] = updatedSectionApprovals;
        } else {
            delete newSections[section];
        }

        const newApprovals = {
            sections: newSections,
            last_updated: new Date().toISOString(),
            last_status: 'removed',
            last_section: section
        };

        console.log('💾 Eliminando aprobación en BD...');
        const { data: updatedForm, error: updateError } = await supabase
            .from('form_responses')
            .update({
                approvals: newApprovals,
                updated_at: new Date().toISOString()
            })
            .eq('id', resolvedFormResponseId)
            .select()
            .single();

        if (updateError) {
            console.error('❌ Error quitando aprobación:', updateError);
            return res.status(500).json({ success: false, error: 'Error al quitar la aprobación', details: updateError.message });
        }

        console.log('✅ Aprobación eliminada exitosamente para sección:', section);
        res.json({
            success: true,
            message: 'Aprobación eliminada exitosamente',
            section: section,
            formulario: updatedForm
        });

    } catch (error) {
        console.error('❌ Error en endpoint /api/formularios/approval/remove:', error);
        res.status(500).json({ success: false, error: 'Error interno del servidor', details: error.message });
    }
});

// Obtener aprobaciones de un formulario (todas o por sección específica)
app.get('/api/formularios/approval/:formResponseId', async (req, res) => {
    try {
        const userId = getAuthenticatedUserId(req);
        const { formResponseId } = req.params;
        const { section } = req.query; // Parámetro opcional para filtrar por sección

        if (!userId) {
            return res.status(401).json({ success: false, error: 'Usuario no autenticado' });
        }

        console.log('🔍 Obteniendo aprobaciones del formulario:', formResponseId, section ? `(sección: ${section})` : '(todas las secciones)');

        const { data: formulario, error } = await supabase
            .from('form_responses')
            .select('id, approvals, created_at, updated_at')
            .eq('id', formResponseId)
            .single();

        if (error || !formulario) {
            console.error('❌ Error obteniendo aprobaciones:', error);
            return res.status(404).json({ success: false, error: 'Formulario no encontrado' });
        }

        const approvals = formulario.approvals || { sections: {} };

        // Si se solicita una sección específica, devolver solo esa
        if (section) {
            const sectionApprovals = approvals.sections?.[section] || [];
            console.log('✅ Aprobaciones de sección obtenidas:', section, sectionApprovals.length);
            return res.json({
                success: true,
                section: section,
                approvals: sectionApprovals,
                formulario
            });
        }

        // Devolver todas las aprobaciones organizadas por sección
        console.log('✅ Aprobaciones obtenidas:', approvals);
        res.json({
            success: true,
            approvals: approvals,
            formulario
        });

    } catch (error) {
        console.error('❌ Error en endpoint GET /api/formularios/approval:', error);
        res.status(500).json({ success: false, error: 'Error interno del servidor' });
    }
});

// ===== Adjuntos de formularios (Supabase Storage) =====
const FORM_ATTACHMENTS_BUCKET = 'form-attachments';

async function ensureFormAttachmentsBucket() {
    try {
        const { data: buckets, error } = await supabase.storage.listBuckets();
        if (error) {
            console.error('❌ Error listando buckets:', error);
            return;
        }
        if (!buckets || !buckets.some(b => b.name === FORM_ATTACHMENTS_BUCKET)) {
            const { error: createError } = await supabase.storage.createBucket(FORM_ATTACHMENTS_BUCKET, { public: false });
            if (createError && !/already exists/i.test(createError.message || '')) {
                console.error('❌ Error creando bucket form-attachments:', createError);
            } else {
                console.log('✅ Bucket form-attachments creado');
            }
        }
    } catch (e) {
        console.error('❌ Error verificando bucket form-attachments:', e);
    }
}
ensureFormAttachmentsBucket();

// Subir un adjunto de formulario (evidencia, conciliación, etc.)
app.post('/api/formularios/attachment', upload.single('file'), async (req, res) => {
    try {
        const userId = getAuthenticatedUserId(req);
        if (!userId) {
            return res.status(401).json({ success: false, error: 'Usuario no autenticado' });
        }
        if (!req.file) {
            return res.status(400).json({ success: false, error: 'No se recibió ningún archivo' });
        }

        const formId = req.body.form_id || 'general';
        const fieldName = req.body.field_name || 'archivo';
        const entityId = req.body.entity_id || 'sin-entidad';
        const commitmentId = req.body.commitment_id || 'sin-compromiso';

        const safeName = String(req.file.originalname || 'archivo').replace(/[^\w.\-áéíóúüñÁÉÍÓÚÜÑ() ]/g, '_');
        const storagePath = `${entityId}/${commitmentId}/${formId}/${fieldName}/${Date.now()}_${safeName}`;

        const { error } = await supabase.storage
            .from(FORM_ATTACHMENTS_BUCKET)
            .upload(storagePath, req.file.buffer, { contentType: req.file.mimetype, upsert: true });

        if (error) {
            console.error('❌ Error subiendo adjunto a Storage:', error);
            return res.status(500).json({ success: false, error: 'Error al subir el archivo' });
        }

        console.log('✅ Adjunto subido:', storagePath);
        res.json({
            success: true,
            path: storagePath,
            name: req.file.originalname,
            size: req.file.size,
            mimetype: req.file.mimetype
        });
    } catch (error) {
        console.error('❌ Error en POST /api/formularios/attachment:', error);
        res.status(500).json({ success: false, error: 'Error interno del servidor' });
    }
});

// Descargar un adjunto de formulario
app.get('/api/formularios/attachment', async (req, res) => {
    try {
        const userId = getAuthenticatedUserId(req);
        if (!userId) {
            return res.status(401).json({ success: false, error: 'Usuario no autenticado' });
        }

        const filePath = req.query.path;
        if (!filePath || String(filePath).includes('..')) {
            return res.status(400).json({ success: false, error: 'Ruta de archivo inválida' });
        }

        const { data, error } = await supabase.storage
            .from(FORM_ATTACHMENTS_BUCKET)
            .download(filePath);

        if (error || !data) {
            console.error('❌ Error descargando adjunto:', error);
            return res.status(404).json({ success: false, error: 'Archivo no encontrado' });
        }

        const downloadName = decodeURIComponent(req.query.name || 'archivo');
        const buffer = Buffer.from(await data.arrayBuffer());
        res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(downloadName)}`);
        res.setHeader('Content-Type', data.type || 'application/octet-stream');
        res.send(buffer);
    } catch (error) {
        console.error('❌ Error en GET /api/formularios/attachment:', error);
        res.status(500).json({ success: false, error: 'Error interno del servidor' });
    }
});

// Endpoint de prueba para verificar tabla entities
app.get('/api/test-entities', requireAdmin, async (req, res) => {
    try {
        console.log('🔍 Verificando tabla entities...');
        
        const { data, error } = await supabase
            .from('entities')
            .select('*')
            .limit(5);
            
        if (error) {
            console.error('❌ Error en tabla entities:', error);
            return res.json({ 
                success: false, 
                error: error.message,
                code: error.code,
                details: error.details
            });
        }
        
        console.log('✅ Tabla entities funciona. Registros encontrados:', data?.length || 0);
        
        res.json({ 
            success: true, 
            message: 'Tabla entities funciona correctamente',
            count: data?.length || 0,
            sample: data
        });
        
    } catch (error) {
        console.error('❌ Error en endpoint test-entities:', error);
        res.status(500).json({ 
            success: false, 
            error: error.message 
        });
    }
});

// ============================================
// ENDPOINTS PARA ANOTACIONES DE PDF
// ============================================

// Guardar anotaciones de un PDF
app.post('/api/pdf-annotations', async (req, res) => {
    try {
        const userId = getAuthenticatedUserId(req);
        if (!userId) {
            return res.status(401).json({ success: false, error: 'Usuario no autenticado' });
        }

        const { documentId, documentPath, annotations } = req.body;
        
        if (!documentId && !documentPath) {
            return res.status(400).json({ success: false, error: 'Se requiere documentId o documentPath' });
        }

        // Identificador único del documento
        const docIdentifier = documentId || documentPath;

        // Obtener contexto de entidad/compromiso desde el propio documento
        let entityId = null;
        let commitmentId = null;
        if (documentId) {
            const { data: doc } = await supabase
                .from('subdocumentos')
                .select('entity_id, commitment_id')
                .eq('id', documentId)
                .maybeSingle();
            if (doc) {
                entityId = doc.entity_id;
                commitmentId = doc.commitment_id;
            }
        }

        // Las anotaciones se comparten por documento (cualquier usuario que pueda
        // ver el archivo en esa entidad/compromiso verá las mismas marcas)
        const { data: existing, error: fetchError } = await supabase
            .from('pdf_annotations')
            .select('id')
            .eq('document_identifier', docIdentifier)
            .maybeSingle();

        if (fetchError && fetchError.code !== 'PGRST116') {
            console.error('Error buscando anotaciones existentes:', fetchError);
        }

        if (existing) {
            // Actualizar anotaciones existentes
            const { error: updateError } = await supabase
                .from('pdf_annotations')
                .update({
                    annotations: annotations,
                    updated_by: userId,
                    entity_id: entityId || null,
                    commitment_id: commitmentId || null,
                    updated_at: new Date().toISOString()
                })
                .eq('id', existing.id);

            if (updateError) {
                console.error('Error actualizando anotaciones:', updateError);
                return res.status(500).json({ success: false, error: 'Error al actualizar anotaciones' });
            }
        } else {
            // Crear nuevas anotaciones
            const { error: insertError } = await supabase
                .from('pdf_annotations')
                .insert({
                    document_identifier: docIdentifier,
                    document_id: documentId || null,
                    document_path: documentPath || null,
                    entity_id: entityId || null,
                    commitment_id: commitmentId || null,
                    user_id: userId,
                    updated_by: userId,
                    annotations: annotations,
                    created_at: new Date().toISOString(),
                    updated_at: new Date().toISOString()
                });

            if (insertError) {
                console.error('Error insertando anotaciones:', insertError);
                return res.status(500).json({ success: false, error: 'Error al guardar anotaciones' });
            }
        }

        console.log('✅ Anotaciones guardadas para documento:', docIdentifier);
        res.json({ success: true });

    } catch (error) {
        console.error('❌ Error en POST /api/pdf-annotations:', error);
        res.status(500).json({ success: false, error: 'Error interno del servidor' });
    }
});

// Obtener anotaciones de un PDF
app.get('/api/pdf-annotations', async (req, res) => {
    try {
        const userId = getAuthenticatedUserId(req);
        if (!userId) {
            return res.status(401).json({ success: false, error: 'Usuario no autenticado' });
        }

        const { documentId, documentPath } = req.query;
        
        if (!documentId && !documentPath) {
            return res.status(400).json({ success: false, error: 'Se requiere documentId o documentPath' });
        }

        const docIdentifier = documentId || documentPath;

        // Las anotaciones se comparten por documento (entidad/compromiso)
        const { data, error } = await supabase
            .from('pdf_annotations')
            .select('annotations')
            .eq('document_identifier', docIdentifier)
            .maybeSingle();

        if (error && error.code !== 'PGRST116') {
            console.error('Error obteniendo anotaciones:', error);
            return res.status(500).json({ success: false, error: 'Error al obtener anotaciones' });
        }

        res.json({ 
            success: true, 
            annotations: data?.annotations || {} 
        });

    } catch (error) {
        console.error('❌ Error en GET /api/pdf-annotations:', error);
        res.status(500).json({ success: false, error: 'Error interno del servidor' });
    }
});

// Exportar PDF con anotaciones integradas
app.post('/api/pdf-annotations/export', async (req, res) => {
    try {
        const userId = getAuthenticatedUserId(req);
        if (!userId) {
            return res.status(401).json({ success: false, error: 'Usuario no autenticado' });
        }

        const { documentId, documentPath, annotations } = req.body;
        
        if (!documentId && !documentPath) {
            return res.status(400).json({ success: false, error: 'Se requiere documentId o documentPath' });
        }

        // Obtener el PDF original
        let pdfBuffer;
        
        if (documentPath) {
            // Descargar desde Storage
            const { data, error } = await supabase.storage
                .from(FORM_ATTACHMENTS_BUCKET)
                .download(documentPath);
            
            if (error) {
                console.error('Error descargando PDF:', error);
                return res.status(404).json({ success: false, error: 'No se encontró el archivo' });
            }
            
            pdfBuffer = Buffer.from(await data.arrayBuffer());
        } else if (documentId) {
            // Obtener documento de subdocumentos
            const { data: doc, error } = await supabase
                .from('subdocumentos')
                .select('metadata')
                .eq('id', documentId)
                .single();
            
            if (error || !doc) {
                return res.status(404).json({ success: false, error: 'Documento no encontrado' });
            }
            
            const docMetadata = parseMetadata(doc.metadata);
            const storagePath = docMetadata?.storagePath;
            
            if (storagePath) {
                // Archivo en Supabase Storage
                const { data: fileData, error: downloadError } = await supabase.storage
                    .from(FORM_ATTACHMENTS_BUCKET)
                    .download(storagePath);
                
                if (downloadError) {
                    return res.status(404).json({ success: false, error: 'No se encontró el archivo' });
                }
                
                pdfBuffer = Buffer.from(await fileData.arrayBuffer());
            } else if (docMetadata?.fileData) {
                // Archivo almacenado como base64 en metadata
                const cleanBase64 = String(docMetadata.fileData).replace(/[^A-Za-z0-9+/=]/g, '');
                pdfBuffer = Buffer.from(cleanBase64, 'base64');
            } else {
                return res.status(400).json({ success: false, error: 'El documento no tiene archivo asociado' });
            }
        }

        // Usar pdf-lib para agregar anotaciones
        const { PDFDocument, rgb, StandardFonts } = require('pdf-lib');
        
        const pdfDoc = await PDFDocument.load(pdfBuffer);
        const pages = pdfDoc.getPages();
        const font = await pdfDoc.embedFont(StandardFonts.Helvetica);

        // Procesar anotaciones por página
        // Las coordenadas están normalizadas (0-1), hay que convertirlas a píxeles de la página
        for (const [pageNumStr, pageAnnotations] of Object.entries(annotations)) {
            const pageNum = parseInt(pageNumStr) - 1; // pdf-lib usa índice 0
            if (pageNum < 0 || pageNum >= pages.length) continue;
            
            const page = pages[pageNum];
            const { width, height } = page.getSize();
            
            // Función para convertir coordenadas normalizadas a píxeles de la página
            const toPageCoords = (normX, normY) => ({
                x: normX * width,
                y: height - (normY * height) // Invertir Y porque PDF tiene origen abajo-izquierda
            });

            for (const ann of pageAnnotations) {
                // Convertir color hex a RGB
                const color = hexToRgb(ann.color || '#ff0000');
                const rgbColor = rgb(color.r / 255, color.g / 255, color.b / 255);
                const strokeWidth = ann.strokeWidth || 2;

                switch (ann.type) {
                    case 'freehand':
                    case 'highlighter':
                        if (ann.path && ann.path.length > 1) {
                            const opacity = ann.type === 'highlighter' ? 0.3 : 1;
                            const lineWidth = ann.type === 'highlighter' ? strokeWidth * 4 : strokeWidth;
                            
                            // Dibujar el trazo como serie de líneas
                            for (let i = 1; i < ann.path.length; i++) {
                                const from = toPageCoords(ann.path[i - 1].x, ann.path[i - 1].y);
                                const to = toPageCoords(ann.path[i].x, ann.path[i].y);
                                
                                page.drawLine({
                                    start: from,
                                    end: to,
                                    thickness: lineWidth,
                                    color: rgbColor,
                                    opacity: opacity
                                });
                            }
                        }
                        break;

                    case 'underline':
                        const ulStart = toPageCoords(ann.startX, ann.startY);
                        const ulEnd = toPageCoords(ann.endX, ann.endY);
                        page.drawLine({
                            start: ulStart,
                            end: ulEnd,
                            thickness: strokeWidth,
                            color: rgbColor
                        });
                        break;

                    case 'circle':
                        const circleStart = toPageCoords(ann.startX, ann.startY);
                        const circleEnd = toPageCoords(ann.endX, ann.endY);
                        const centerX = (circleStart.x + circleEnd.x) / 2;
                        const centerY = (circleStart.y + circleEnd.y) / 2;
                        const radiusX = Math.abs(circleEnd.x - circleStart.x) / 2;
                        const radiusY = Math.abs(circleEnd.y - circleStart.y) / 2;
                        
                        page.drawEllipse({
                            x: centerX,
                            y: centerY,
                            xScale: radiusX,
                            yScale: radiusY,
                            borderColor: rgbColor,
                            borderWidth: strokeWidth
                        });
                        break;

                    case 'rectangle':
                        const rectStart = toPageCoords(ann.startX, ann.startY);
                        const rectEnd = toPageCoords(ann.endX, ann.endY);
                        const rectX = Math.min(rectStart.x, rectEnd.x);
                        const rectY = Math.min(rectStart.y, rectEnd.y);
                        const rectWidth = Math.abs(rectEnd.x - rectStart.x);
                        const rectHeight = Math.abs(rectEnd.y - rectStart.y);
                        
                        page.drawRectangle({
                            x: rectX,
                            y: rectY,
                            width: rectWidth,
                            height: rectHeight,
                            borderColor: rgbColor,
                            borderWidth: strokeWidth
                        });
                        break;

                    case 'arrow':
                        const arrowStart = toPageCoords(ann.startX, ann.startY);
                        const arrowEnd = toPageCoords(ann.endX, ann.endY);
                        
                        // Línea principal
                        page.drawLine({
                            start: arrowStart,
                            end: arrowEnd,
                            thickness: strokeWidth,
                            color: rgbColor
                        });
                        
                        // Punta de flecha (calcular en coordenadas de página)
                        const angle = Math.atan2(arrowStart.y - arrowEnd.y, arrowEnd.x - arrowStart.x);
                        const headLength = 15;
                        
                        const arrowX1 = arrowEnd.x - headLength * Math.cos(angle - Math.PI / 6);
                        const arrowY1 = arrowEnd.y + headLength * Math.sin(angle - Math.PI / 6);
                        const arrowX2 = arrowEnd.x - headLength * Math.cos(angle + Math.PI / 6);
                        const arrowY2 = arrowEnd.y + headLength * Math.sin(angle + Math.PI / 6);
                        
                        page.drawLine({
                            start: arrowEnd,
                            end: { x: arrowX1, y: arrowY1 },
                            thickness: strokeWidth,
                            color: rgbColor
                        });
                        page.drawLine({
                            start: arrowEnd,
                            end: { x: arrowX2, y: arrowY2 },
                            thickness: strokeWidth,
                            color: rgbColor
                        });
                        break;

                    case 'text':
                        const textPos = toPageCoords(ann.x, ann.y);
                        const fontSize = ann.fontSize || 14;
                        page.drawText(ann.text || '', {
                            x: textPos.x,
                            y: textPos.y,
                            size: fontSize,
                            font: font,
                            color: rgbColor
                        });
                        break;
                }
            }
        }

        // Generar PDF modificado
        const modifiedPdfBytes = await pdfDoc.save();
        
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', 'attachment; filename="documento_anotado.pdf"');
        res.send(Buffer.from(modifiedPdfBytes));

        console.log('✅ PDF exportado con anotaciones');

    } catch (error) {
        console.error('❌ Error en POST /api/pdf-annotations/export:', error);
        res.status(500).json({ success: false, error: 'Error al exportar PDF: ' + error.message });
    }
});

// Función auxiliar para convertir hex a RGB
function hexToRgb(hex) {
    const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
    return result ? {
        r: parseInt(result[1], 16),
        g: parseInt(result[2], 16),
        b: parseInt(result[3], 16)
    } : { r: 255, g: 0, b: 0 };
}

// Iniciar servidor
app.listen(PORT, () => {
    console.log(`\ud83d\ude80 Servidor CFE INSIGHT corriendo en http://localhost:${PORT}`);
    console.log(`\ud83d\udcdd Visor de PDF con anotaciones habilitado`);
    console.log(`\ud83d\udcc1 Archivos est\u00e1ticos servidos desde: ${path.join(__dirname, 'App')}`);
    console.log(`\ud83d\udcca Procesamiento de archivos Excel habilitado`);
    console.log(`\ud83d\udcdd Account Assignments API habilitada`);
    console.log(`\ud83d\udcca Financial Groups API habilitada`);
    console.log(`\ud83d\udcca Accounts API habilitada`);
    console.log(`\ud83d\udcc1 Subcarpetas y Subdocumentos API habilitada`);
});

module.exports = app;
