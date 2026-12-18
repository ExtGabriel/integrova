/**
 * CFE INSIGHT - API CLIENT (VANILLA JS) - ESTABILIZADO v2
 * 
 * Cliente centralizado DEFENSIVO para Supabase + APIs.
 * Expone window.API con métodos seguros.
 * 
 * CRÍTICO:
 * - supabaseClient.js DEBE cargarse antes
 * - window.API SIEMPRE existirá (nunca será undefined)
 * - Todos los módulos tienen stubs seguros
 * - No hay propiedades undefined
 */

(function () {
    'use strict';

    console.log('⏳ api-client.js v2: Inicializando con API.Entities.delete()...');

    /**
     * ==========================================
     * INICIALIZACIÓN
     * ==========================================
     */

    // Esperar a que Supabase esté inicializado
    let supabaseReady = window.supabaseReady || Promise.resolve();
    if (!supabaseReady || !supabaseReady.then) {
        supabaseReady = Promise.resolve();
    }

    // Estado global
    let currentSession = null;
    let currentProfile = null;

    /**
     * Helper: Validar que Supabase está disponible
     */
    async function getSupabaseClient() {
        if (window.getSupabaseClient) {
            return await window.getSupabaseClient();
        }
        console.error('❌ api-client.js: getSupabaseClient no disponible');
        return null;
    }

    /**
     * ==========================================
     * CONSTANTES GLOBALES - VALIDACIÓN DE ROLES
     * ==========================================
     * 
     * Roles existentes en public.users.role:
     * - 'admin': Administrador del sistema
     * - 'user': Usuario normal
     * - 'auditor': Auditor básico
     * - 'auditor_senior': Auditor senior
     * - 'socio': Socio de la empresa
     * - 'cliente': Cliente externo
     * 
     * NOTA: Estos roles deben coincidir con ALLOWED_GLOBAL_ROLES en usuarios.js
     */
    const VALID_GLOBAL_ROLES = ['admin', 'user', 'auditor', 'auditor_senior', 'socio', 'cliente'];

    /**
     * VISIBILIDAD POR ROL (CLIENTE)
     * - Cliente: solo ve entidades/compromisos asignados.
     * - Resto de roles: acceso total.
     * - Asignación directa por compromiso: commitments.clients / assigned_client_ids.
     * - Entidades: por entity_users (cliente) o por entidad vinculada a compromisos asignados.
     */
    const CLIENT_ROLE_NAMES = ['cliente', 'client'];
    function normalizeRoleName(role) { return String(role || '').trim().toLowerCase(); }
    function isClientRole(role) { return CLIENT_ROLE_NAMES.includes(normalizeRoleName(role)); }
    async function getCurrentUserContext() {
        try { if (window.currentUserReady && typeof window.currentUserReady.then === 'function') await window.currentUserReady; } catch (_) {}
        const user = window.currentUser || window.currentUserProfile || null;
        const id = user?.id || user?.user_id || null;
        const role = normalizeRoleName(user?.role || user?.user_role || '');
        return { user, id, role };
    }
    function parseIdCollection(value) {
        if (value == null) return [];
        let raw = value;
        if (typeof raw === 'string') {
            const trimmed = raw.trim();
            if (!trimmed) return [];
            try { raw = JSON.parse(trimmed); } catch (_) { raw = trimmed.split(',').map(s => s.trim()).filter(Boolean); }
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
        const candidates = [record.clients, record.assigned_client_ids, record.assigned_clients, record.client_ids, record.clientes, record.assignedClientIds, record.assignedClients];
        const ids = new Set();
        candidates.forEach(c => parseIdCollection(c).forEach(id => ids.add(String(id))));
        ['client_id','cliente_id','assigned_client_id'].forEach(k => { const v = record[k]; if (v != null && String(v).trim()) ids.add(String(v).trim()); });
        return [...ids];
    }
    function isRecordAssignedToClient(record, userId) {
        if (!userId) return false;
        return extractAssignedClientIds(record).includes(String(userId));
    }
    async function fetchClientAssignedEntityIds(client, userId) {
        const ids = new Set();
        if (!client || !userId) return ids;
        try {
            const { data, error } = await client.from('entity_users').select('entity_id').eq('user_id', userId).eq('role', 'cliente');
            if (!error && Array.isArray(data)) data.forEach(r => { if (r && r.entity_id != null) ids.add(String(r.entity_id)); });
        } catch (_) {}
        return ids;
    }
    async function fetchCommitmentsForClientFilter(client) {
        if (!client) return [];
        try { const { data, error } = await client.from('commitments').select('*'); if (error) return []; return Array.isArray(data) ? data : []; } catch (_) { return []; }
    }
    function filterCommitmentsForClient(commitments, userId) {
        const list = Array.isArray(commitments) ? commitments : [];
        if (!userId) return [];
        return list.filter(c => isRecordAssignedToClient(c, userId));
    }
    function collectCommitmentEntityRefs(commitments) {
        const refs = new Set();
        (commitments || []).forEach(c => { if (!c) return; [c.entity_id,c.entity,c.entityId,c.entity_uuid,c.entity_ref].forEach(v => { if (v != null && String(v).trim()) refs.add(String(v).trim()); }); });
        return refs;
    }
    function entityMatchesRefs(entity, refs) {
        if (!entity || !refs || refs.size === 0) return false;
        return [entity.id, entity.entity_id, entity.uuid, entity.code].some(v => v != null && refs.has(String(v).trim()));
    }
    async function filterEntitiesForClient(client, entities, userId) {
        const list = Array.isArray(entities) ? entities : [];
        if (!userId) return [];
        const [assignedEntityIds, allCommitments] = await Promise.all([fetchClientAssignedEntityIds(client, userId), fetchCommitmentsForClientFilter(client)]);
        const assignedCommitments = filterCommitmentsForClient(allCommitments, userId);
        const commitmentEntityRefs = collectCommitmentEntityRefs(assignedCommitments);
        return list.filter(entity => {
            const entityId = entity?.id != null ? String(entity.id) : null;
            const entityCode = entity?.entity_id != null ? String(entity.entity_id) : null;
            if (entityId && assignedEntityIds.has(entityId)) return true;
            if (entityCode && assignedEntityIds.has(entityCode)) return true;
            if (isRecordAssignedToClient(entity, userId)) return true;
            if (entityMatchesRefs(entity, commitmentEntityRefs)) return true;
            return false;
        });
    }


    /**
     * ==========================================
     * HELPER: MÓDULOS SEGUROS - TOLERANCIA A TABLAS INEXISTENTES
     * ==========================================
     * 
     * Esta función GARANTIZA:
     * - El módulo SIEMPRE existe
     * - getAll() SIEMPRE retorna { success: boolean, data: [] }
     * - Nunca undefined, nunca error fatal
     * - Tolera tablas no existentes en Supabase (404/PGRST205)
     */
    function createSafeModule(tableName) {
        return {
            async getAll() {
                try {
                    const client = await getSupabaseClient();
                    if (!client) {
                        console.warn(`⚠️ [${tableName}] Supabase no disponible, retornando []`);
                        return { success: true, data: [] };
                    }

                    const { data, error } = await client.from(tableName).select('*');

                    // Si hay error, verificar si es porque la tabla no existe
                    if (error) {
                        const isTableNotFound =
                            error.message?.includes('PGRST205') ||
                            error.message?.includes('404') ||
                            error.message?.includes('relation');

                        if (isTableNotFound) {
                            console.warn(`⚠️ [${tableName}] Tabla no existe (intencional en modo demo), retornando []`);
                        } else {
                            console.warn(`⚠️ [${tableName}] Error Supabase:`, error.message);
                        }
                        return { success: true, data: [] };
                    }

                    return { success: true, data: data || [] };
                } catch (err) {
                    console.warn(`⚠️ [${tableName}] Excepción:`, err.message);
                    return { success: true, data: [] };
                }
            },

            async getById(id) {
                try {
                    const client = await getSupabaseClient();
                    if (!client) return { success: true, data: null };

                    const { data, error } = await client
                        .from(tableName)
                        .select('*')
                        .eq('id', id)
                        .single();

                    if (error) {
                        const isTableNotFound =
                            error.message?.includes('PGRST205') ||
                            error.message?.includes('404') ||
                            error.message?.includes('relation');

                        if (!isTableNotFound) {
                            console.warn(`⚠️ [${tableName}.getById] Error:`, error.message);
                        }
                        return { success: true, data: null };
                    }

                    return { success: true, data };
                } catch (err) {
                    console.warn(`⚠️ [${tableName}.getById] Excepción:`, err.message);
                    return { success: true, data: null };
                }
            }
        };
    }

    /**
     * ==========================================
     * FUNCIONES CORE DE SESIÓN Y PERFIL
     * ==========================================
     */

    /**
     * Obtener sesión actual desde Supabase
     */
    async function getSession() {
        try {
            if (!window.getSupabaseSession) {
                console.warn('⚠️ getSupabaseSession no disponible');
                return null;
            }

            const { data, error } = await window.getSupabaseSession();
            if (error || !data.session) {
                return null;
            }

            currentSession = data.session;
            return currentSession;
        } catch (err) {
            console.error('❌ Error obteniendo sesión:', err);
            return null;
        }
    }

    /**
     * Obtener perfil del usuario autenticado
     */
    async function getMyProfile() {
        try {
            const client = await getSupabaseClient();
            if (!client) {
                console.error('❌ Supabase no disponible para getMyProfile');
                return null;
            }

            // Obtener usuario autenticado
            const { data: { user }, error: userError } = await client.auth.getUser();
            if (userError || !user) {
                console.error('❌ No hay usuario autenticado:', userError?.message);
                return null;
            }

            // Obtener perfil de users table
            const { data, error } = await client
                .from('users')
                .select('*')
                .eq('id', user.id)
                .single();

            if (error) {
                console.error('❌ Error cargando perfil:', error);
                return null;
            }

            currentProfile = data;
            return data;
        } catch (err) {
            console.error('❌ Error en getMyProfile:', err);
            return null;
        }
    }

    /**
     * Cerrar sesión
     */
    async function signOut() {
        try {
            // Get current user info before logout
            const currentUserInfo = {
                username: window.currentUser?.username,
                email: window.currentUser?.email
            };
            
            console.log('🔄 Registrando logout para:', currentUserInfo.username);

            // Registrar logout usando la información guardada
            if (currentUserInfo.username) {
                try {
                    const result = await logAuditEvent('logout', {
                        email: currentUserInfo.email,
                        success: true,
                        logout_time: new Date().toISOString(),
                        session_duration: currentSession ? 'active' : 'expired'
                    });
                    
                    if (result.success) {
                        console.log('✅ Logout registrado para:', currentUserInfo.username);
                    } else {
                        console.warn('⚠️ No se pudo registrar logout:', result.error);
                    }
                } catch (auditError) {
                    console.warn('⚠️ Error registrando logout:', auditError.message);
                    // Continuar con el logout aunque falle el registro
                }
            }

            const client = await getSupabaseClient();
            if (client) {
                await client.auth.signOut();
            }
            currentSession = null;
            currentProfile = null;
            sessionStorage.removeItem('userUI');
            return { success: true };
        } catch (err) {
            console.error('❌ Error cerrando sesión:', err);
            return { success: false, error: err.message };
        }
    }

    /**
     * Registrar una acción de usuario en la tabla records (bitácora de Registros)
     * Soporta dos firmas:
     *   logAction(action, entity, commitment, details)
     *   logAction(username, action, entity, commitment, details)
     * @returns {Promise<{success: boolean, error?: string}>}
     */
    async function logAction(...args) {
        try {
            let username, action, entity, commitment, details;

            if (args.length >= 5) {
                [username, action, entity, commitment, details] = args;
            } else {
                [action, entity, commitment, details] = args;
                const u = window.currentUser || null;
                username = u?.username || u?.name || u?.email || 'unknown';
            }

            const client = await getSupabaseClient();
            if (!client) {
                return { success: false, error: 'Supabase client no disponible' };
            }

            const payload = {
                username,
                action,
                entity: entity ?? null,
                commitment: commitment ?? null,
                details: details ?? null,
                timestamp: new Date().toISOString()
            };

            const { data, error } = await client.from('records').insert([payload]).select();

            if (error) {
                console.warn('⚠️ logAction insert error:', error.message);
                return { success: false, error: error.message };
            }

            return { success: true, data: data?.[0] };
        } catch (err) {
            console.warn('⚠️ logAction exception:', err.message);
            return { success: false, error: err.message };
        }
    }

    /**
     * Registrar evento de auditoría
     * @param {string} action - Tipo de acción (login, logout, create_user, etc.)
     * @param {object} details - Detalles adicionales del evento
     * @returns {Promise<{success: boolean, error?: string}>}
     */
    async function logAuditEvent(action, details = {}) {
        try {
            const client = await getSupabaseClient();
            if (!client) {
                console.warn('⚠️ No hay cliente Supabase para registrar auditoría');
                return { success: false, error: 'No hay cliente Supabase' };
            }

            // Obtener usuario actual (con fallback para logout)
            let currentUser = window.currentUser;
            
            // Si no hay usuario actual, intentar desde sessionStorage (para logout)
            if (!currentUser && details.email) {
                currentUser = {
                    username: details.email.split('@')[0],
                    email: details.email,
                    id: null
                };
                console.log('🔄 Usando fallback de usuario desde details para auditoría');
            }
            
            if (!currentUser) {
                console.warn('⚠️ No hay usuario actual para registrar auditoría');
                return { success: false, error: 'No hay usuario actual' };
            }

            // Preparar datos del evento
            const auditData = {
                user_id: currentUser.id || null,
                username: currentUser.username || currentUser.email || 'unknown',
                action: action,
                activity_type: action,
                ip_address: null, // Se puede obtener con una función adicional si se necesita
                user_agent: navigator.userAgent,
                details: {
                    ...details,
                    timestamp: new Date().toISOString(),
                    session_id: currentSession?.access_token ? 'active' : 'none'
                }
            };

            console.log(`🔍 Registrando evento de auditoría: ${action}`, auditData);

            // Insertar en audit_logs
            const { data, error } = await client
                .from('audit_logs')
                .insert([auditData])
                .select();

            if (error) {
                console.error('❌ Error registrando evento de auditoría:', error);
                // Si la tabla no existe, no es crítico, solo logueamos
                if (error.code === 'PGRST116') {
                    console.log('ℹ️ Tabla audit_logs no existe, omitiendo registro');
                    return { success: true }; // No es error crítico
                }
                return { success: false, error: error.message };
            }

            console.log(`✅ Evento de auditoría registrado: ${action}`);
            return { success: true, data: data?.[0] };

        } catch (err) {
            console.error('❌ Excepción registrando auditoría:', err);
            return { success: false, error: err.message };
        }
    }

    /**
     * Iniciar sesión
     */
    async function login(email, password) {
        try {
            if (!email || !password) {
                throw new Error('Email y contraseña son requeridos');
            }

            const client = await getSupabaseClient();
            if (!client) {
                throw new Error('Cliente Supabase no disponible');
            }

            // Intentar login
            const { data, error } = await client.auth.signInWithPassword({
                email: email,
                password: password
            });

            if (error) {
                // Registrar intento fallido
                await logAuditEvent('login_failed', {
                    email: email,
                    error: error.message,
                    reason: 'authentication_failed'
                });
                throw error;
            }

            if (!data || !data.session) {
                const error = new Error('No se pudo establecer la sesión');
                await logAuditEvent('login_failed', {
                    email: email,
                    error: error.message,
                    reason: 'no_session_created'
                });
                throw error;
            }

            currentSession = data.session;
            
            // Registrar login exitoso
            await logAuditEvent('login', {
                email: email,
                success: true,
                login_time: new Date().toISOString()
            });

            return { success: true, session: data.session };
        } catch (err) {
            console.error('❌ Error en login:', err);
            return { success: false, error: err.message || err };
        }
    }

    /**
     * ==========================================
     * MÓDULOS DE API - STUBS SEGUROS
     * ==========================================
     */

    /**
     * Helper: Tolerar tablas no existentes
     * Si la tabla no existe, loguea pero retorna éxito con array vacío
     */
    function handleTableNotFound(err, tableName) {
        // Detectar errores de tabla no existente (PGRST205, 404, "relation ... does not exist")
        const message = err?.message || '';
        const isPgrst205 = err.code === 'PGRST205' || message.includes('PGRST205');
        const isHttp404 = message.includes('404 Not Found');
        const isRelationDoesNotExist = /relation .* does not exist/i.test(message);

        const isTableNotFound = isPgrst205 || isHttp404 || isRelationDoesNotExist;

        if (isTableNotFound) {
            console.warn(`⚠️ Tabla "${tableName}" no existe aún. Retornando array vacío.`);
            return true; // Marcar como "tabla no encontrada pero tolerable"
        }
        return false;
    }

    /**
     * Módulo: Entidades
     * ✅ Implementación completa con RLS activo
     * ✅ list(), create(), assignUser()
     * ✅ Patrón defensivo: verifica permisos y disponibilidad
     * ✅ GARANTÍA: window.API.Entities SIEMPRE existe, nunca undefined
     */
    function buildEntityMetadata(payload = {}) {
        return {
            country: payload.country ?? null,
            address: payload.address ?? null,
            email: payload.email ?? null,
            phone: payload.phone ?? null,
            encargado: payload.encargado ?? null,
            es_grupo: payload.is_group ?? false,
            relationship_type: payload.relationship_type ?? 'none',
            parent_id: payload.parent_id ?? null
        };
    }

    function normalizeEntityPayload(raw = {}) {
        if (!raw || typeof raw !== 'object') {
            return {};
        }

        const payload = {};

        const simpleFields = [
            'name',
            'entity_id', 'entityId',
            'description',
            'status',
            'country', 'address', 'email', 'phone',
            'is_group', 'relationship_type', 'parent_id', 'parentId',
            'metadata', 'responsible', 'created_by',
            'nit', 'organization_type', 'project_type', 'business_name',
            'auditors', 'clients'
        ];
        simpleFields.forEach(field => {
            if (Object.prototype.hasOwnProperty.call(raw, field)) {
                const targetKey = field === 'entityId' ? 'entity_id' : field === 'parentId' ? 'parent_id' : field;
                const value = raw[field];
                payload[targetKey] = value === '' ? null : value;
            }
        });

        if (Object.prototype.hasOwnProperty.call(raw, 'encargado')) {
            const value = raw.encargado === '' ? null : raw.encargado;
            payload.encargado = value;
            payload.responsible = value;
        } else if (Object.prototype.hasOwnProperty.call(raw, 'responsible')) {
            payload.responsible = raw.responsible === '' ? null : raw.responsible;
        }

        // Normalizar defaults
        if (payload.status === undefined || payload.status === null) {
            payload.status = 'activa';
        }

        if (payload.is_group === undefined || payload.is_group === null) {
            payload.is_group = false;
        }

        if (payload.relationship_type === undefined || payload.relationship_type === null) {
            payload.relationship_type = 'none';
        }

        if (payload.entity_id === undefined || payload.entity_id === null) {
            payload.entity_id = null;
        }

        if (payload.parent_id === undefined) {
            payload.parent_id = null;
        }

        if (!payload.metadata) {
            payload.metadata = buildEntityMetadata(payload);
        }

        return payload;
    }

    function deriveUserName(user) {
        if (!user) {
            return 'Usuario desconocido';
        }

        if (user.full_name) {
            return user.full_name;
        }

        if (user.raw_user_meta_data) {
            try {
                const meta = typeof user.raw_user_meta_data === 'string'
                    ? JSON.parse(user.raw_user_meta_data)
                    : user.raw_user_meta_data;
                if (meta) {
                    return meta.full_name || meta.name || meta.nombre || meta.display_name || user.email || 'Usuario desconocido';
                }
            } catch (err) {
                console.warn('⚠️ [deriveUserName] Error parseando metadata de usuario:', err);
            }
        }

        if (user.email) {
            return user.email;
        }

        return 'Usuario desconocido';
    }

    /**
     * Elimina un dataset (conjuntos_datos) y sus dependencias en orden de FK.
     * Réplica del helper del servidor para el borrado directo como respaldo.
     */
    async function deleteDatasetCascadeClient(client, datasetId) {
        const warn = (label, error) => console.warn(`⚠️ [Entities.delete] ${label}:`, error?.message || error);

        const { data: ledgerRuns } = await client
            .from('ledger_integrity_runs')
            .select('id')
            .eq('dataset_id', datasetId);
        const ledgerRunIds = (ledgerRuns || []).map(r => r.id);
        if (ledgerRunIds.length) {
            const { error } = await client.from('ledger_integrity_rows').delete().in('run_id', ledgerRunIds);
            if (error) warn('filas de ledger', error);
        }
        const { error: ledgerError } = await client.from('ledger_integrity_runs').delete().eq('dataset_id', datasetId);
        if (ledgerError) warn('validaciones ledger', ledgerError);

        const { data: snapshots } = await client
            .from('financial_group_snapshots')
            .select('id')
            .eq('dataset_id', datasetId);
        const snapshotIds = (snapshots || []).map(s => s.id);
        if (snapshotIds.length) {
            const { error } = await client.from('financial_group_rows').delete().in('snapshot_id', snapshotIds);
            if (error) warn('filas de grupos financieros', error);
        }
        const { error: snapshotsError } = await client.from('financial_group_snapshots').delete().eq('dataset_id', datasetId);
        if (snapshotsError) warn('snapshots de grupos financieros', snapshotsError);

        // Asignaciones antes que cuentas_contables por la FK account_id
        const { error: assignmentsError } = await client.from('account_assignments').delete().eq('dataset_id', datasetId);
        if (assignmentsError) warn('asignaciones', assignmentsError);

        const { error: adjustmentsError } = await client.from('ajustes_financieros').delete().eq('dataset_id', datasetId);
        if (adjustmentsError) warn('ajustes', adjustmentsError);

        const { error: estadosError } = await client.from('estados_financieros').delete().eq('conjunto_id', datasetId);
        if (estadosError) warn('estados financieros', estadosError);

        const { error: cuentasError } = await client.from('cuentas_contables').delete().eq('conjunto_id', datasetId);
        if (cuentasError) warn('cuentas contables', cuentasError);

        const { error: datasetError } = await client.from('conjuntos_datos').delete().eq('id', datasetId);
        if (datasetError) warn('dataset principal', datasetError);
        return !datasetError;
    }

    /**
     * Borrado en cascada directo contra Supabase como respaldo cuando el
     * endpoint del servidor no está disponible. Sujeto a las políticas RLS
     * del usuario actual, por eso se prefiere el endpoint con service role.
     */
    async function deleteEntityDirectly(client, entityId) {
        const warn = (label, error) => console.warn(`⚠️ [Entities.delete] ${label}:`, error?.message || error);

        const selectEq = async (table, column, value) => {
            const { data, error } = await client.from(table).select('id').eq(column, value);
            if (error) { warn(`${table} where ${column}=${value}`, error); return []; }
            return data || [];
        };
        const delEq = async (table, column, value) => {
            const { error } = await client.from(table).delete().eq(column, value);
            if (error) warn(`${table} where ${column}=${value}`, error);
        };
        const delIn = async (table, column, values) => {
            if (!values?.length) return;
            const { error } = await client.from(table).delete().in(column, values);
            if (error) warn(`${table} where ${column} IN (...)`, error);
        };

        // La entidad puede referenciarse por uuid (id) o por código texto (entity_id)
        const { data: entityRow } = await client
            .from('entities')
            .select('id, entity_id')
            .eq('id', entityId)
            .maybeSingle();
        const entityKeys = [...new Set([entityId, entityRow?.entity_id].filter(Boolean))];

        // Compromisos de la entidad (columnas entity_id y entity)
        const commitmentIds = new Set();
        for (const key of entityKeys) {
            for (const r of await selectEq('commitments', 'entity_id', key)) commitmentIds.add(r.id);
            for (const r of await selectEq('commitments', 'entity', key)) commitmentIds.add(r.id);
        }
        const commitmentIdList = [...commitmentIds];
        const delByEntity = (table, column = 'entity_id') =>
            Promise.all(entityKeys.map(k => delEq(table, column, k)));
        const delByCommitments = (table, column = 'commitment_id') =>
            delIn(table, column, commitmentIdList);

        // Datasets de la entidad/compromisos con toda su cascada
        const datasetIds = new Set();
        for (const key of entityKeys) {
            for (const r of await selectEq('conjuntos_datos', 'entity_id', key)) datasetIds.add(r.id);
        }
        for (const cid of commitmentIdList) {
            for (const r of await selectEq('conjuntos_datos', 'commitment_id', cid)) datasetIds.add(r.id);
        }
        for (const datasetId of datasetIds) {
            await deleteDatasetCascadeClient(client, datasetId);
        }

        // ledger_integrity_rows -> ledger_integrity_runs (run_id)
        const runIds = new Set();
        for (const key of entityKeys) for (const r of await selectEq('ledger_integrity_runs', 'entity_id', key)) runIds.add(r.id);
        for (const cid of commitmentIdList) for (const r of await selectEq('ledger_integrity_runs', 'commitment_id', cid)) runIds.add(r.id);
        await delIn('ledger_integrity_rows', 'run_id', [...runIds]);
        await delByEntity('ledger_integrity_rows'); await delByCommitments('ledger_integrity_rows');
        await delByEntity('ledger_integrity_runs'); await delByCommitments('ledger_integrity_runs');

        // consulta_envios -> consultas (consulta_id)
        const consultaIds = new Set();
        for (const key of entityKeys) for (const r of await selectEq('consultas', 'entity_id', key)) consultaIds.add(r.id);
        for (const cid of commitmentIdList) for (const r of await selectEq('consultas', 'commitment_id', cid)) consultaIds.add(r.id);
        await delIn('consulta_envios', 'consulta_id', [...consultaIds]);
        await delByEntity('consultas'); await delByCommitments('consultas');

        // subdocumentos -> subcarpetas (parent_folder_id)
        const subfolderIds = new Set();
        for (const key of entityKeys) for (const r of await selectEq('subcarpetas', 'entity_id', key)) subfolderIds.add(r.id);
        for (const cid of commitmentIdList) for (const r of await selectEq('subcarpetas', 'commitment_id', cid)) subfolderIds.add(r.id);
        await delIn('subdocumentos', 'parent_folder_id', [...subfolderIds]);
        await delByEntity('subdocumentos'); await delByCommitments('subdocumentos');
        await delIn('subcarpetas', 'parent_folder_id', [...subfolderIds]);
        await delByEntity('subcarpetas'); await delByCommitments('subcarpetas');

        // Resto de tablas ligadas por contexto
        await delByEntity('observaciones'); await delByCommitments('observaciones');
        await delByEntity('account_assignments'); await delByCommitments('account_assignments');
        await delByEntity('cuentas_contables'); await delByCommitments('cuentas_contables');
        await delByEntity('form_responses'); await delByCommitments('form_responses');

        // Compromisos, usuarios asignados y finalmente la entidad
        await delIn('commitments', 'id', commitmentIdList);
        for (const key of entityKeys) {
            await delEq('commitments', 'entity_id', key);
            await delEq('commitments', 'entity', key);
        }
        await delByEntity('entity_users');

        const { data, error } = await client
            .from('entities')
            .delete()
            .eq('id', entityId)
            .select()
            .single();

        if (error) return { data: null, error: error.message };
        return { data: data || { id: entityId }, error: null };
    }

    const EntitiesModule = {
        /**
         * Listar todas las entidades visibles para el usuario actual
         * RLS filtra automáticamente según permisos
         * @returns {Promise<{data: Array, error: null|string}>}
         */
        async list() {
            try {
                const client = await getSupabaseClient();
                if (!client) {
                    console.error('❌ [Entities.list] Supabase no disponible');
                    return { data: [], error: 'Supabase no disponible' };
                }

                // RLS aplica automáticamente los filtros
                const { data, error } = await client
                    .from('entities')
                    .select('*')
                    .order('name', { ascending: true });

                if (error) {
                    // Tolerar tabla inexistente en desarrollo
                    if (handleTableNotFound(error, 'entities')) {
                        return { data: [], error: null };
                    }
                    console.error('❌ [Entities.list] Error Supabase:', error.message);
                    return { data: [], error: error.message };
                }

                // Garantizar que siempre retornamos un array
                let entities = Array.isArray(data) ? data : [];
                // Filtro centralizado: cliente solo ve entidades asignadas
                try {
                    const ctx = await getCurrentUserContext();
                    if (isClientRole(ctx.role)) {
                        entities = await filterEntitiesForClient(client, entities, ctx.id);
                    }
                } catch (filterErr) {
                    console.warn('[Entities.list] No se pudo aplicar filtro por rol cliente:', filterErr?.message || filterErr);
                }
                return { data: entities || [], error: null };
            } catch (err) {
                console.error('❌ [Entities.list] Excepción:', err);
                return { data: [], error: err.message };
            }
        },

        /**
         * Crear una nueva entidad (solo admins)
         * @param {Object} data - { name: string, responsible: string }
         * @returns {Promise<{data: Object|null, error: null|string}>}
         */
        async create(data) {
            try {
                const client = await getSupabaseClient();
                if (!client) {
                    console.error('❌ [Entities.create] Supabase no disponible');
                    return { data: null, error: 'Supabase no disponible' };
                }

                // Verificar permisos de administrador
                if (window.currentUserReady) {
                    await window.currentUserReady;
                }

                if (!window.currentUser || !window.currentUser.role) {
                    console.error('❌ [Entities.create] Usuario no autenticado');
                    return { data: null, error: 'Usuario no autenticado' };
                }

                const userRole = window.currentUser.role;
                const allowedEntityAdminRoles = ['admin', 'auditor', 'auditor_senior'];

                // Solo roles autorizados pueden crear entidades
                if (!allowedEntityAdminRoles.includes(userRole)) {
                    console.error('❌ [Entities.create] Permiso denegado. Rol:', userRole);
                    return { data: null, error: 'Solo administradores pueden crear entidades' };
                }

                // Validar datos requeridos
                if (!data || !data.name) {
                    console.error('❌ [Entities.create] Nombre es requerido');
                    return { data: null, error: 'El nombre de la entidad es requerido' };
                }

                // Preparar datos para inserción
                const entityData = normalizeEntityPayload({
                    ...data,
                    created_by: window.currentUser?.id || null
                });

                if (!entityData.metadata) {
                    entityData.metadata = buildEntityMetadata(entityData);
                }

                if (entityData.created_by === null) {
                    delete entityData.created_by;
                }

                const { data: newEntity, error } = await client
                    .from('entities')
                    .insert(entityData)
                    .select()
                    .single();

                if (error) {
                    console.error('❌ [Entities.create] Error Supabase:', error.message);
                    return { data: null, error: error.message };
                }

                console.log('✅ [Entities.create] Entidad creada:', newEntity);
                return { data: newEntity, error: null };
            } catch (err) {
                console.error('❌ [Entities.create] Excepción:', err);
                return { data: null, error: err.message };
            }
        },

        /**
         * Asignar un usuario a una entidad (solo admins)
         * @param {string|number} entityId - ID de la entidad
         * @param {string} userId - ID del usuario
         * @param {string} role - Rol del usuario en la entidad
         * @returns {Promise<{data: Object|null, error: null|string}>}
         */
        async assignUser(entityId, userId, role = 'member') {
            try {
                const client = await getSupabaseClient();
                if (!client) {
                    console.error('❌ [Entities.assignUser] Supabase no disponible');
                    return { data: null, error: 'Supabase no disponible' };
                }

                // Verificar permisos de administrador
                if (window.currentUserReady) {
                    await window.currentUserReady;
                }

                if (!window.currentUser || !window.currentUser.role) {
                    console.error('❌ [Entities.assignUser] Usuario no autenticado');
                    return { data: null, error: 'Usuario no autenticado' };
                }

                const userRole = window.currentUser.role;
                const allowedEntityAdminRoles = ['admin', 'auditor', 'auditor_senior'];

                // Solo roles autorizados pueden asignar usuarios
                if (!allowedEntityAdminRoles.includes(userRole)) {
                    console.error('❌ [Entities.assignUser] Permiso denegado. Rol:', userRole);
                    return { data: null, error: 'Solo administradores pueden asignar usuarios' };
                }

                // Validar parámetros
                if (!entityId || !userId) {
                    console.error('❌ [Entities.assignUser] entityId y userId son requeridos');
                    return { data: null, error: 'entityId y userId son requeridos' };
                }

                // Insertar en entity_users
                const assignmentData = {
                    entity_id: entityId,
                    user_id: userId,
                    role: role
                };

                const { data: assignment, error } = await client
                    .from('entity_users')
                    .insert(assignmentData)
                    .select()
                    .single();

                if (error) {
                    console.error('❌ [Entities.assignUser] Error Supabase:', error.message);
                    return { data: null, error: error.message };
                }

                console.log('✅ [Entities.assignUser] Usuario asignado:', assignment);
                return { data: assignment, error: null };
            } catch (err) {
                console.error('❌ [Entities.assignUser] Excepción:', err);
                return { data: null, error: err.message };
            }
        },

        // Mantener compatibilidad con el patrón anterior
        async getAll() {
            const result = await this.list();
            return { success: !result.error, data: result.data };
        },

        async getById(id) {
            try {
                const client = await getSupabaseClient();
                if (!client) return { success: true, data: null };

                const { data, error } = await client
                    .from('entities')
                    .select('*')
                    .eq('id', id)
                    .single();

                if (error) {
                    const isTableNotFound =
                        error.message?.includes('PGRST205') ||
                        error.message?.includes('404') ||
                        error.message?.includes('relation');

                    if (!isTableNotFound) {
                        console.warn('⚠️ [Entities.getById] Error:', error.message);
                    }
                    return { success: true, data: null };
                }

                // Filtro centralizado: cliente solo puede ver entidad asignada
                try {
                    const ctx = await getCurrentUserContext();
                    if (isClientRole(ctx.role)) {
                        const allowed = await filterEntitiesForClient(client, data ? [data] : [], ctx.id);
                        if (!allowed.length) {
                            return { success: false, data: null, error: 'Acceso denegado: entidad no asignada al cliente' };
                        }
                    }
                } catch (filterErr) {
                    console.warn('[Entities.getById] No se pudo aplicar filtro por rol cliente:', filterErr?.message || filterErr);
                }
                return { success: true, data };
            } catch (err) {
                console.warn('⚠️ [Entities.getById] Excepción:', err.message);
                return { success: true, data: null };
            }
        },

        /**
         * Actualizar una entidad existente (solo admins)
         * @param {string|number} entityId - ID de la entidad
         * @param {Object} updates - Datos a actualizar
         * @returns {Promise<{data: Object|null, error: null|string}>}
         */
        async update(entityId, updates) {
            try {
                const client = await getSupabaseClient();
                if (!client) {
                    console.error('❌ [Entities.update] Supabase no disponible');
                    return { data: null, error: 'Supabase no disponible' };
                }

                // Verificar permisos de administrador
                if (window.currentUserReady) {
                    await window.currentUserReady;
                }

                if (!window.currentUser || !window.currentUser.role) {
                    console.error('❌ [Entities.update] Usuario no autenticado');
                    return { data: null, error: 'Usuario no autenticado' };
                }

                const userRole = window.currentUser.role;
                const allowedEntityAdminRoles = ['admin', 'auditor', 'auditor_senior'];

                // Solo roles autorizados pueden actualizar entidades
                if (!allowedEntityAdminRoles.includes(userRole)) {
                    console.error('❌ [Entities.update] Permiso denegado. Rol:', userRole);
                    return { data: null, error: 'Solo administradores pueden actualizar entidades' };
                }

                // Validar parámetros
                if (!entityId) {
                    console.error('❌ [Entities.update] ID es requerido');
                    return { data: null, error: 'El ID de la entidad es requerido' };
                }

                if (!updates || typeof updates !== 'object') {
                    console.error('❌ [Entities.update] Datos de actualización inválidos');
                    return { data: null, error: 'Datos de actualización inválidos' };
                }

                const normalizedUpdates = normalizeEntityPayload(updates);

                const { data, error } = await client
                    .from('entities')
                    .update(normalizedUpdates)
                    .eq('id', entityId)
                    .select()
                    .single();

                if (error) {
                    console.error('❌ [Entities.update] Error Supabase:', error.message);
                    return { data: null, error: error.message };
                }

                console.log('✅ [Entities.update] Entidad actualizada:', data);
                return { data: data, error: null };
            } catch (err) {
                console.error('❌ [Entities.update] Excepción:', err);
                return { data: null, error: err.message };
            }
        },

        /**
         * Eliminar una entidad (solo admins)
         * @param {string} entityId - ID de la entidad
         * @returns {Promise<{data: Object|null, error: null|string}>}
         */
        async delete(entityId) {
            try {
                const client = await getSupabaseClient();
                if (!client) {
                    console.error('❌ [Entities.delete] Supabase no disponible');
                    return { data: null, error: 'Supabase no disponible' };
                }

                // Verificar permisos de administrador
                if (window.currentUserReady) {
                    await window.currentUserReady;
                }

                if (!window.currentUser || !window.currentUser.role) {
                    console.error('❌ [Entities.delete] Usuario no autenticado');
                    return { data: null, error: 'Usuario no autenticado' };
                }

                const userRole = window.currentUser.role;
                const allowedEntityAdminRoles = ['admin', 'auditor', 'auditor_senior'];

                // Solo roles autorizados pueden eliminar entidades
                if (!allowedEntityAdminRoles.includes(userRole)) {
                    console.error('❌ [Entities.delete] Permiso denegado. Rol:', userRole);
                    return { data: null, error: 'Solo administradores pueden eliminar entidades' };
                }

                // Validar ID
                if (!entityId) {
                    console.error('❌ [Entities.delete] ID es requerido');
                    return { data: null, error: 'El ID de la entidad es requerido' };
                }

                // Borrado en cascada vía servidor (DELETE /api/entities/:id con
                // service role): cubre todas las tablas dependientes y no está
                // sujeto a las políticas RLS del cliente.
                try {
                    const apiBase = (window.APP_CONFIG && window.APP_CONFIG.API_BASE_URL)
                        || window.API_BASE_URL
                        || window.location.origin;
                    const response = await window.authenticatedFetch(`${apiBase}/api/entities/${entityId}`, { method: 'DELETE' });
                    const result = await response.json().catch(() => ({}));

                    if (response.ok && result.success) {
                        console.log('✅ [Entities.delete] Entidad eliminada en cascada vía servidor:', entityId);
                        return { data: result.data?.deletedEntity || result.data || { id: entityId }, error: null };
                    }

                    // Si el endpoint no existe (backend sin actualizar), usar el
                    // borrado directo en cascada como respaldo.
                    if (response.status === 404) {
                        console.warn('⚠️ [Entities.delete] Endpoint de cascada no disponible, usando borrado directo');
                        return await deleteEntityDirectly(client, entityId);
                    }

                    console.error('❌ [Entities.delete] Error del servidor:', result.error || response.status);
                    return { data: null, error: result.error || `Error del servidor (${response.status})` };
                } catch (fetchError) {
                    console.warn('⚠️ [Entities.delete] Servidor no disponible, usando borrado directo:', fetchError.message);
                    return await deleteEntityDirectly(client, entityId);
                }
            } catch (err) {
                console.error('❌ [Entities.delete] Excepción:', err);
                return { data: null, error: err.message };
            }
        }
    };

    /**
     * ==========================================
     * MÓDULO: ENTITY USERS (Usuarios por Entidad)
     * ==========================================
     * 
     * Gestiona la tabla public.entity_users
     * ROLES PERMITIDOS: 'owner', 'auditor', 'viewer'
     * 
     * IMPORTANTE: 
     * - Estos NO son roles globales (public.users.role)
     * - Son roles POR ENTIDAD (asignaciones específicas)
     * 
     * ARQUITECTURA:
     * - entity_users.role: 'owner' | 'auditor' | 'viewer'
     * - users.role: 'admin' | 'user' (roles globales)
     * 
     * EJEMPLO DE USO:
     * ```javascript
     * // Asignar usuario como owner
     * const result = await API.EntityUsers.assign('entity-123', 'user-456', 'owner');
     * 
     * // Cambiar rol a auditor
     * await API.EntityUsers.updateRole('entity-123', 'user-456', 'auditor');
     * 
     * // Obtener rol actual
     * const { data } = await API.EntityUsers.getUserRole('entity-123', 'user-456');
     * console.log(data.role); // 'auditor'
     * 
     * // Listar todos los usuarios de una entidad
     * const { data: users } = await API.EntityUsers.listByEntity('entity-123');
     * 
     * // Remover usuario
     * await API.EntityUsers.remove('entity-123', 'user-456');
     * ```
     */
    const ENTITY_USER_ROLES = ['owner', 'auditor', 'viewer'];
    const entityUserHooks = { assign: [], updateRole: [], remove: [] };

    function emitEntityUserHook(event, payload) {
        const handlers = entityUserHooks[event] || [];
        handlers.forEach(fn => {
            try { fn(payload); } catch (err) { console.warn(`⚠️ EntityUsers hook error (${event}):`, err); }
        });
    }

    function registerEntityUserHook(event, handler) {
        if (!entityUserHooks[event] || typeof handler !== 'function') {
            console.warn(`⚠️ EntityUsers.on: evento inválido (${event}) o handler no es función`);
            return () => { };
        }
        entityUserHooks[event].push(handler);
        return () => {
            const idx = entityUserHooks[event].indexOf(handler);
            if (idx >= 0) entityUserHooks[event].splice(idx, 1);
        };
    }

    function normalizeEntityRole(role) {
        return String(role || '').toLowerCase().trim();
    }

    async function ensureAdminRole() {
        if (window.currentUserReady) {
            await window.currentUserReady;
        }

        if (!window.currentUser || !window.currentUser.role) {
            return { ok: false, error: 'Usuario no autenticado' };
        }

        if (window.currentUser.role !== 'admin') {
            return { ok: false, error: 'Solo administradores pueden gestionar roles por entidad' };
        }

        return { ok: true };
    }

    const EntityUsersModule = {
        // Constantes públicas
        ALLOWED_ROLES: ENTITY_USER_ROLES,

        // Sistema de hooks
        on: registerEntityUserHook,

        /**
         * Listar usuarios asignados a una entidad específica
         * 
         * @param {string|number} entityId - ID de la entidad
         * @returns {Promise<{data: Array, error: null|string}>}
         * 
         * Formato de retorno:
         * {
         *   data: [
         *     {
         *       id: number,
         *       entity_id: string,
         *       user_id: string,
         *       role: 'owner'|'auditor'|'viewer',
         *       created_at: string,
         *       user_name: string,
         *       user_email: string,
         *       user_role: 'admin'|'user'
         *     }
         *   ],
         *   error: null
         * }
         */
        async listByEntity(entityId) {
            try {
                const client = await getSupabaseClient();
                if (!client) {
                    console.error('❌ [EntityUsers.listByEntity] Supabase no disponible');
                    return { data: [], error: 'Supabase no disponible' };
                }

                if (!entityId) {
                    console.error('❌ [EntityUsers.listByEntity] entityId es requerido');
                    return { data: [], error: 'entityId es requerido' };
                }

                // Unir entity_users con users para obtener información completa
                const { data, error } = await client
                    .from('entity_users')
                    .select(`
                        id,
                        entity_id,
                        user_id,
                        role,
                        created_at,
                        users:user_id (
                            id,
                            full_name,
                            email,
                            role,
                            raw_user_meta_data
                        )
                    `)
                    .eq('entity_id', entityId);

                if (error) {
                    // Tolerar tabla inexistente
                    if (handleTableNotFound(error, 'entity_users')) {
                        return { data: [], error: null };
                    }
                    console.error('❌ [EntityUsers.listByEntity] Error Supabase:', error.message);
                    return { data: [], error: error.message };
                }

                // Transformar datos para compatibilidad
                const transformedData = (data || []).map(item => ({
                    id: item.id,
                    entity_id: item.entity_id,
                    user_id: item.user_id,
                    role: item.role,
                    created_at: item.created_at,
                    user_name: deriveUserName(item.users),
                    user_email: item.users?.email || '',
                    user_role: item.users?.role || ''
                }));

                return { data: transformedData, error: null };
            } catch (err) {
                console.error('❌ [EntityUsers.listByEntity] Excepción:', err);
                return { data: [], error: err.message };
            }
        },

        /**
         * Asignar un usuario a una entidad
         * 
         * @param {string|number} entityId - ID de la entidad
         * @param {string} userId - ID del usuario
         * @param {string} role - Rol a asignar: 'owner' | 'auditor' | 'viewer'
         * @returns {Promise<{data: object|null, error: string|null}>}
         * 
         * Validaciones:
         * - Solo admins pueden asignar usuarios
         * - Roles válidos: owner, auditor, viewer
         * - NO usa users.role (usa entity_users.role)
         */
        async assign(entityId, userId, role) {
            try {
                const client = await getSupabaseClient();
                if (!client) {
                    console.error('❌ [EntityUsers.create] Supabase no disponible');
                    return { data: null, error: 'Supabase no disponible' };
                }

                // Validar parámetros
                if (!entityId || !userId) {
                    console.error('❌ [EntityUsers.create] entityId y userId son requeridos');
                    return { data: null, error: 'entityId y userId son requeridos' };
                }

                const normalizedRole = normalizeEntityRole(role);
                if (!ENTITY_USER_ROLES.includes(normalizedRole)) {
                    console.error('❌ [EntityUsers.assign] Rol inválido:', role);
                    return { data: null, error: 'Rol inválido. Usa owner, auditor o viewer' };
                }

                // Verificar permisos de administrador
                const adminCheck = await ensureAdminRole();
                if (!adminCheck.ok) {
                    console.error('❌ [EntityUsers.assign] Permiso denegado');
                    return { data: null, error: adminCheck.error };
                }

                // Insertar en entity_users
                const assignmentData = {
                    entity_id: entityId,
                    user_id: userId,
                    role: normalizedRole
                };

                const { data, error } = await client
                    .from('entity_users')
                    .insert(assignmentData)
                    .select()
                    .single();

                if (error) {
                    console.error('❌ [EntityUsers.create] Error Supabase:', error.message);
                    return { data: null, error: error.message };
                }

                console.log('✅ [EntityUsers.assign] Usuario asignado:', data);
                emitEntityUserHook('assign', { entityId, userId, role: normalizedRole, record: data });
                return { data: data, error: null };
            } catch (err) {
                console.error('❌ [EntityUsers.assign] Excepción:', err);
                return { data: null, error: err.message };
            }
        },

        /**
         * Actualizar rol de un usuario en una entidad
         * 
         * @param {string|number} entityId - ID de la entidad
         * @param {string} userId - ID del usuario
         * @param {string} role - Nuevo rol: 'owner' | 'auditor' | 'viewer'
         * @returns {Promise<{data: object|null, error: string|null}>}
         * 
         * IMPORTANTE:
         * - Cambia el rol en entity_users (NO en users)
         * - Solo admins pueden cambiar roles
         */
        async updateRole(entityId, userId, role) {
            try {
                const client = await getSupabaseClient();
                if (!client) return { data: null, error: 'Supabase no disponible' };

                if (!entityId || !userId) {
                    return { data: null, error: 'entityId y userId son requeridos' };
                }

                const normalizedRole = normalizeEntityRole(role);
                if (!ENTITY_USER_ROLES.includes(normalizedRole)) {
                    return { data: null, error: 'Rol inválido. Usa owner, auditor o viewer' };
                }

                const adminCheck = await ensureAdminRole();
                if (!adminCheck.ok) {
                    return { data: null, error: adminCheck.error };
                }

                const { data, error } = await client
                    .from('entity_users')
                    .update({ role: normalizedRole })
                    .eq('entity_id', entityId)
                    .eq('user_id', userId)
                    .select()
                    .single();

                if (error) {
                    console.error('❌ [EntityUsers.updateRole] Error:', error.message);
                    return { data: null, error: error.message };
                }

                emitEntityUserHook('updateRole', { entityId, userId, role: normalizedRole, record: data });
                return { data, error: null };
            } catch (err) {
                console.error('❌ [EntityUsers.updateRole] Excepción:', err);
                return { data: null, error: err.message };
            }
        },

        /**
         * Remover un usuario de una entidad
         * 
         * @param {string|number} entityId - ID de la entidad
         * @param {string} userId - ID del usuario
         * @returns {Promise<{data: object|null, error: string|null}>}
         * 
         * NOTA:
         * - Elimina la relación en entity_users
         * - NO afecta users.role (rol global)
         * - Solo admins pueden remover usuarios
         */
        async remove(entityId, userId) {
            try {
                const client = await getSupabaseClient();
                if (!client) return { data: null, error: 'Supabase no disponible' };

                if (!entityId || !userId) {
                    return { data: null, error: 'entityId y userId son requeridos' };
                }

                const adminCheck = await ensureAdminRole();
                if (!adminCheck.ok) {
                    return { data: null, error: adminCheck.error };
                }

                const { error } = await client
                    .from('entity_users')
                    .delete()
                    .eq('entity_id', entityId)
                    .eq('user_id', userId);

                if (error) {
                    console.error('❌ [EntityUsers.remove] Error:', error.message);
                    return { data: null, error: error.message };
                }

                emitEntityUserHook('remove', { entityId, userId });
                return { data: { entity_id: entityId, user_id: userId }, error: null };
            } catch (err) {
                console.error('❌ [EntityUsers.remove] Excepción:', err);
                return { data: null, error: err.message };
            }
        },

        /**
         * Obtener el rol de un usuario en una entidad específica
         * 
         * @param {string|number} entityId - ID de la entidad
         * @param {string} userId - ID del usuario
         * @returns {Promise<{data: object|null, error: string|null}>}
         * 
         * Formato de retorno exitoso:
         * {
         *   data: {
         *     role: 'owner'|'auditor'|'viewer',
         *     entity_id: string,
         *     user_id: string,
         *     created_at: string
         *   },
         *   error: null
         * }
         * 
         * Si no tiene rol asignado:
         * { data: null, error: null }
         */
        async getUserRole(entityId, userId) {
            try {
                const client = await getSupabaseClient();
                if (!client) {
                    return { data: null, error: 'Supabase no disponible' };
                }

                if (!entityId || !userId) {
                    return { data: null, error: 'entityId y userId son requeridos' };
                }

                const { data, error } = await client
                    .from('entity_users')
                    .select('role, entity_id, user_id, created_at')
                    .eq('entity_id', entityId)
                    .eq('user_id', userId)
                    .maybeSingle();

                if (error) {
                    // Tolerar tabla inexistente
                    if (handleTableNotFound(error, 'entity_users')) {
                        return { data: null, error: null };
                    }
                    console.error('❌ [EntityUsers.getUserRole] Error:', error.message);
                    return { data: null, error: error.message };
                }

                // Si no hay asignación, retornar null sin error
                if (!data) {
                    return { data: null, error: null };
                }

                return { data, error: null };
            } catch (err) {
                console.error('❌ [EntityUsers.getUserRole] Excepción:', err);
                return { data: null, error: err.message };
            }
        },

        // Compatibilidad hacia atrás (create → assign)
        async create(entityId, userId, role = 'owner') {
            return this.assign(entityId, userId, role);
        }
    };

    /**
     * Módulo: Compromisos
     * ✅ Tolera tabla inexistente: retorna { success, data: [] }
     * ✅ GARANTÍA: window.API.Commitments SIEMPRE existe, nunca undefined
     */
    const CommitmentsModule = (() => {
        const base = createSafeModule('commitments');
        return {
            ...base,
            async getAll() {
                const result = await base.getAll();
                try {
                    const ctx = await getCurrentUserContext();
                    if (result && result.success && isClientRole(ctx.role)) {
                        result.data = filterCommitmentsForClient(result.data || [], ctx.id);
                    }
                } catch (filterErr) {
                    console.warn('[Commitments.getAll] No se pudo aplicar filtro por rol cliente:', filterErr?.message || filterErr);
                }
                return result;
            },
            async getById(id) {
                const result = await base.getById(id);
                try {
                    const ctx = await getCurrentUserContext();
                    if (isClientRole(ctx.role)) {
                        const allowed = result && result.data && isRecordAssignedToClient(result.data, ctx.id);
                        if (!allowed) {
                            return { success: false, data: null, error: 'Acceso denegado: compromiso no asignado al cliente' };
                        }
                    }
                } catch (filterErr) {
                    console.warn('[Commitments.getById] No se pudo aplicar filtro por rol cliente:', filterErr?.message || filterErr);
                }
                return result;
            }
        };
    })();

    /**
     * Módulo: Compromisos
     * ✅ Implementación completa con métodos CRUD
     * ✅ GARANTÍA: window.API.Commitments SIEMPRE existe, nunca undefined
     */
    const Commitments = {
        /**
         * Listar todos los compromisos visibles para el usuario actual
         * RLS filtra automáticamente según permisos
         * @returns {Promise<{data: Array, error: null|string}>}
         */
        async list() {
            try {
                const client = await getSupabaseClient();
                if (!client) {
                    console.warn('⚠️ [Commitments.list] Supabase no disponible, retornando []');
                    return { success: true, data: [] };
                }

                const { data, error } = await client
                    .from('commitments')
                    .select('*')
                    .order('created_at', { ascending: false });

                if (error) {
                    // Tolerar tabla inexistente
                    const isTableNotFound =
                        error.message?.includes('PGRST205') ||
                        error.message?.includes('404') ||
                        error.message?.includes('relation');

                    if (isTableNotFound) {
                        console.warn('⚠️ Tabla "commitments" no existe aún. Retornando array vacío.');
                        return { success: true, data: [] };
                    } else {
                        console.warn('⚠️ [Commitments.list] Error Supabase:', error.message);
                        return { success: true, data: [] };
                    }
                }

                let commitments = Array.isArray(data) ? data : [];
                try {
                    const ctx = await getCurrentUserContext();
                    if (isClientRole(ctx.role)) {
                        commitments = filterCommitmentsForClient(commitments, ctx.id);
                    }
                } catch (filterErr) {
                    console.warn('[Commitments.list] No se pudo aplicar filtro por rol cliente:', filterErr?.message || filterErr);
                }
                return { success: !error, data: commitments || [] };
            } catch (err) {
                console.warn('⚠️ [Commitments.list] Excepción:', err.message);
                return { success: true, data: [] };
            }
        },

        /**
         * Crear un nuevo compromiso
         * @param {Object} commitmentData - { name, description, start_date, end_date, status, entity_id, work_group_id }
         * @returns {Promise<{data: Object, error: null|string}>}
         */
        async create(commitmentData) {
            try {
                const client = await getSupabaseClient();
                if (!client) {
                    console.error('❌ [Commitments.create] Supabase no disponible');
                    return { success: false, error: 'Supabase no disponible' };
                }

                const { data, error } = await client
                    .from('commitments')
                    .insert([commitmentData])
                    .select()
                    .single();

                if (error) {
                    console.error('❌ [Commitments.create] Error Supabase:', error.message);
                    return { success: false, error: error.message };
                }

                console.log('✅ [Commitments.create] Compromiso creado:', data);
                return { success: true, data };
            } catch (err) {
                console.error('❌ [Commitments.create] Excepción:', err.message);
                return { success: false, error: err.message };
            }
        },

        /**
         * Obtener un compromiso por ID
         * @param {number} id - ID del compromiso
         * @returns {Promise<{data: Object|null, error: null|string}>}
         */
        async getById(id) {
            try {
                const client = await getSupabaseClient();
                if (!client) {
                    console.error('❌ [Commitments.getById] Supabase no disponible');
                    return { success: true, data: null };
                }

                const { data, error } = await client
                    .from('commitments')
                    .select('*')
                    .eq('id', id)
                    .single();

                if (error) {
                    const isTableNotFound =
                        error.message?.includes('PGRST205') ||
                        error.message?.includes('404') ||
                        error.message?.includes('relation');

                    if (isTableNotFound) {
                        console.warn(`⚠️ [Commitments.getById] Compromiso ${id} no encontrado.`);
                        return { success: true, data: null };
                    } else {
                        console.warn(`⚠️ [Commitments.getById] Error Supabase:`, error.message);
                        return { success: true, data: null };
                    }
                }

                return { success: !error, data };
            } catch (err) {
                console.error('❌ [Commitments.getById] Excepción:', err.message);
                return { success: true, data: null };
            }
        },

        /**
         * Actualizar un compromiso existente
         * @param {number} id - ID del compromiso
         * @param {Object} updates - Datos a actualizar
         * @returns {Promise<{data: Object|null, error: null|string}>}
         */
        async update(id, updates) {
            try {
                const client = await getSupabaseClient();
                if (!client) {
                    console.error('❌ [Commitments.update] Supabase no disponible');
                    return { success: false, error: 'Supabase no disponible' };
                }

                const { data, error } = await client
                    .from('commitments')
                    .update(updates)
                    .eq('id', id)
                    .select()
                    .single();

                if (error) {
                    const isTableNotFound =
                        error.message?.includes('PGRST205') ||
                        error.message?.includes('404') ||
                        error.message?.includes('relation');

                    if (isTableNotFound) {
                        console.warn(`⚠️ [Commitments.update] Compromiso ${id} no encontrado.`);
                        return { success: true, data: null };
                    } else {
                        console.warn(`⚠️ [Commitments.update] Error Supabase:`, error.message);
                        return { success: true, data: null };
                    }
                }

                console.log('✅ [Commitments.update] Compromiso actualizado:', data);
                return { success: !error, data };
            } catch (err) {
                console.error('❌ [Commitments.update] Excepción:', err.message);
                return { success: true, data: null };
            }
        },

        /**
         * Eliminar un compromiso
         * @param {number} id - ID del compromiso
         * @returns {Promise<{data: Object|null, error: null|string}>}
         */
        async delete(id) {
            try {
                const client = await getSupabaseClient();
                if (!client) {
                    console.error('❌ [Commitments.delete] Supabase no disponible');
                    return { success: false, error: 'Supabase no disponible' };
                }

                const { error } = await client
                    .from('commitments')
                    .delete()
                    .eq('id', id);

                if (error) {
                    const isTableNotFound =
                        error.message?.includes('PGRST205') ||
                        error.message?.includes('404') ||
                        error.message?.includes('relation');

                    if (isTableNotFound) {
                        console.warn(`⚠️ [Commitments.delete] Compromiso ${id} no encontrado.`);
                        return { success: true, data: null };
                    } else {
                        console.warn(`⚠️ [Commitments.delete] Error Supabase:`, error.message);
                        return { success: true, data: null };
                    }
                }

                console.log('✅ [Commitments.delete] Compromiso eliminado:', id);
                return { success: true, data: { id } };
            } catch (err) {
                console.error('❌ [Commitments.delete] Excepción:', err.message);
                return { success: true, data: null };
            }
        },

        // Mantener compatibilidad con el patrón anterior
        async getAll() {
            const result = await this.list();
            return { success: !result.error, data: result.data };
        }
    };

    /**
     * Módulo: Usuarios
     * ✅ Tolera tabla inexistente: retorna [] sin error
     * ✅ Métodos defensivos para cambiar roles, estado, permisos
     */
    const UsersModule = {
        async getAll() {
            try {
                // SIEMPRE intentar backend /api/users primero (sin RLS, datos frescos)
                console.log('👑 Intentando backend /api/users (service role)...');
                try {
                    const apiBaseUrl = (window.API_BASE_URL || window.APP_CONFIG?.API_BASE_URL || window.location.origin || '').replace(/\/$/, '');
                    const response = await window.authenticatedFetch(`${apiBaseUrl}/api/users`);
                    if (response.ok) {
                        const result = await response.json();
                        console.log(`✅ Backend /api/users: ${result.data.length} usuarios`);
                        
                        // Limpiar caché local para asegurar datos frescos
                        try {
                            sessionStorage.removeItem('usersCache');
                            console.log('🗑️ usersCache limpiada después de obtener datos frescos');
                        } catch (e) {
                            console.warn('⚠️ No se pudo limpiar usersCache:', e.message);
                        }
                        
                        return { success: true, data: result.data };
                    } else {
                        console.log('⚠️ Backend /api/users falló, usando fallback a Supabase');
                    }
                } catch (backendErr) {
                    console.log('⚠️ Backend /api/users no disponible, usando fallback a Supabase');
                }

                // Fallback: usar Supabase directo
                const client = await getSupabaseClient();
                if (!client) return { success: true, data: [] };

                let query = client.from('users').select('*');
                
                // Si el usuario actual es admin, intentar bypass RLS
                if (window.currentUser && window.currentUser.role === 'admin') {
                    console.log('🔑 Usuario admin detectado, intentando obtener todos los usuarios...');
                    const { data, error } = await query;

                    console.log('🔍 Debug getAll users:', {
                        totalUsers: data?.length || 0,
                        users: data?.map(u => ({ id: u.id, email: u.email, role: u.role, is_active: u.is_active })) || [],
                        hasError: !!error,
                        error: error?.message
                    });

                    if (error) {
                        if (handleTableNotFound(error, 'users')) {
                            return { success: true, data: [] };
                        }
                        
                        // Si es error de permisos, intentar consulta alternativa
                        if (error.message?.includes('permission') || error.code === 'PGRST301') {
                            console.log('🔄 Error de permisos, intentando consulta alternativa...');
                            
                            // Consulta alternativa: incluir roles globales conocidos
                            const { data: altData, error: altError } = await client
                                .from('users')
                                .select('*')
                                .in('role', ['admin', 'user', 'auditor', 'auditor_senior', 'socio', 'cliente']);
                                
                            if (!altError && altData) {
                                console.log(`✅ Consulta alternativa exitosa: ${altData.length} usuarios`);
                                return { success: true, data: altData };
                            }
                        }
                        
                        // Log más detallado del error
                        console.error('❌ Users.getAll error:', {
                            message: error.message,
                            code: error.code,
                            details: error.details,
                            hint: error.hint
                        });
                        throw error;
                    }
                    
                    // Si la consulta directa funcionó pero devuelve pocos usuarios,
                    // podría ser por RLS restrictivo
                    if (data && data.length === 1 && window.currentUser) {
                        console.log('⚠️ Solo se obtuvo 1 usuario, posible restricción RLS');
                        console.log('💡 Considera revisar las políticas RLS en Supabase Dashboard');
                        
                        // Intentar con RPC como último recurso
                        console.log('🔄 Intentando obtener usuarios vía RPC...');
                        try {
                            const { data: rpcData, error: rpcError } = await client.rpc('get_all_users');
                            
                            if (!rpcError && rpcData) {
                                console.log(`✅ RPC exitoso: ${rpcData.length} usuarios`);
                                return { success: true, data: rpcData };
                            } else {
                                console.log('❌ RPC falló:', rpcError?.message);
                            }
                        } catch (rpcErr) {
                            console.log('❌ Error en RPC:', rpcErr.message);
                        }
                    }
                    
                    return { success: true, data: data || [] };
                } else {
                    // Para usuarios no admin, aplicar consulta normal con RLS
                    const { data, error } = await query;
                    
                    if (error) {
                        if (handleTableNotFound(error, 'users')) {
                            return { success: true, data: [] };
                        }
                        throw error;
                    }
                    
                    return { success: true, data: data || [] };
                }
            } catch (err) {
                console.error('⚠️ Users.getAll excepción:', err.message, err);
                return { success: true, data: [] };
            }
        },

        /**
         * Obtener todos los usuarios usando RPC (bypass RLS)
         * Solo funciona para administradores y si la función RPC existe
         */
        async getAllWithRPC() {
            try {
                const client = await getSupabaseClient();
                if (!client) return { success: true, data: [] };

                // Verificar que el usuario sea admin
                if (!window.currentUser || window.currentUser.role !== 'admin') {
                    console.warn('⚠️ getAllWithRPC: Solo disponible para administradores');
                    return { success: false, error: 'Solo administradores pueden usar esta función' };
                }

                console.log('🔄 Obteniendo todos los usuarios vía RPC...');
                
                const { data, error } = await client.rpc('get_all_users');
                
                if (error) {
                    console.error('❌ Error en RPC get_all_users:', error);
                    return { success: false, error: error.message };
                }
                
                console.log(`✅ RPC exitoso: ${data?.length || 0} usuarios obtenidos`);
                return { success: true, data: data || [] };
                
            } catch (err) {
                console.error('⚠️ Users.getAllWithRPC excepción:', err.message);
                return { success: false, error: err.message };
            }
        },

        /**
         * Eliminar un usuario (solo admins)
         * @param {string} userId - ID del usuario a eliminar
         * @returns {Promise<{success: boolean, data: *, error: *}>}
         */
        async delete(userId) {
            try {
                const client = await getSupabaseClient();
                if (!client) {
                    return { success: false, error: 'Supabase no disponible' };
                }

                // Verificar permisos de administrador
                if (window.currentUserReady) {
                    await window.currentUserReady;
                }

                if (!window.currentUser || !window.currentUser.role) {
                    return { success: false, error: 'Usuario no autenticado' };
                }

                const userRole = window.currentUser.role;

                // Solo admins pueden eliminar usuarios
                if (userRole !== 'admin') {
                    return { success: false, error: 'Solo administradores pueden eliminar usuarios' };
                }

                // Validar ID
                if (!userId) {
                    return { success: false, error: 'ID de usuario es requerido' };
                }

                // Prevenir auto-eliminación
                if (userId === window.currentUser.id) {
                    return { success: false, error: 'No puedes eliminar tu propio usuario' };
                }

                console.log(`🗑️ Eliminando usuario ${userId}...`);
                console.log('🔍 Debug - Usuario actual:', window.currentUser);
                console.log('🔍 Debug - Client auth:', client.auth.session());

                // Paso 1: Verificar que el usuario existe antes de eliminar
                const { data: existingUser, error: checkError } = await client
                    .from('users')
                    .select('id, email, role')
                    .eq('id', userId)
                    .single();

                if (checkError) {
                    console.error('❌ Error verificando usuario existente:', checkError);
                    return { success: false, error: `Error verificando usuario: ${checkError.message}` };
                }

                if (!existingUser) {
                    console.warn('⚠️ Usuario no encontrado en la base de datos');
                    return { success: false, error: 'Usuario no encontrado' };
                }

                console.log('📋 Usuario a eliminar:', existingUser);

                // Paso 2: Intentar eliminar con RPC (bypass RLS)
                console.log('🔄 Intentando eliminar vía RPC...');
                try {
                    const { data: rpcData, error: rpcError } = await client.rpc('delete_user_by_id', {
                        user_id_to_delete: userId
                    });

                    if (!rpcError && rpcData !== null) {
                        console.log('✅ RPC exitoso:', rpcData);
                        return { success: true, data: { id: userId, method: 'rpc' }, error: null };
                    } else {
                        console.log('❌ RPC falló:', rpcError?.message);
                    }
                } catch (rpcErr) {
                    console.log('❌ Error en RPC:', rpcErr.message);
                }

                // Paso 3: Si RPC falla, intentar eliminación directa
                console.log('🔄 Intentando eliminación directa...');
                const { data: deleteData, error: dbError } = await client
                    .from('users')
                    .delete()
                    .eq('id', userId)
                    .select();

                if (dbError) {
                    console.error('❌ Error eliminando de tabla users:', dbError);
                    console.error('🔍 Detalles del error:', {
                        message: dbError.message,
                        code: dbError.code,
                        details: dbError.details,
                        hint: dbError.hint
                    });
                    
                    // Si es error de permisos, sugerir solución
                    if (dbError.message?.includes('permission') || dbError.code === 'PGRST301') {
                        return { 
                            success: false, 
                            error: 'Error de permisos. Las políticas RLS pueden estar bloqueando la eliminación. Contacta al administrador de Supabase.' 
                        };
                    }
                    
                    return { success: false, error: dbError.message || 'Error al eliminar usuario de la base de datos' };
                }

                console.log('✅ Eliminación directa exitosa:', deleteData);
                console.log(`🗑️ Usuario ${userId} eliminado correctamente`);

                // Paso 4: Verificar que realmente se eliminó
                const { data: verifyData, error: verifyError } = await client
                    .from('users')
                    .select('id')
                    .eq('id', userId);

                if (verifyError) {
                    console.warn('⚠️ No se pudo verificar la eliminación:', verifyError);
                } else if (verifyData && verifyData.length > 0) {
                    console.error('❌ CRÍTICO: Usuario todavía existe después de eliminar');
                    return { success: false, error: 'Error: El usuario no fue eliminado correctamente' };
                }

                return { success: true, data: { id: userId, method: 'direct' }, error: null };

            } catch (err) {
                console.error('❌ Users.delete excepción:', err);
                return { success: false, error: err.message || 'Error desconocido al eliminar usuario' };
            }
        },

        async getById(id) {
            try {
                const client = await getSupabaseClient();
                if (!client) return { success: true, data: null };

                const { data, error } = await client.from('users').select('*').eq('id', id).single();
                if (error) {
                    if (handleTableNotFound(error, 'users')) {
                        return { success: true, data: null };
                    }
                    throw error;
                }
                return { success: true, data };
            } catch (err) {
                console.warn('⚠️ Users.getById:', err.message);
                return { success: true, data: null };
            }
        },

        /**
         * Crear un nuevo usuario
         * @param {Object} userData - { email, password, name, role, phone, team }
         * @returns {Promise<{success: boolean, data: *, error: *}>}
         */
        async create(userData) {
            try {
                const client = await getSupabaseClient();
                if (!client) {
                    return { success: false, error: 'Supabase no disponible' };
                }

                // Verificar permisos de administrador
                if (window.currentUserReady) {
                    await window.currentUserReady;
                }

                if (!window.currentUser || !window.currentUser.role) {
                    return { success: false, error: 'Usuario no autenticado' };
                }

                const userRole = window.currentUser.role;

                // Solo admins pueden crear usuarios
                if (userRole !== 'admin') {
                    return { success: false, error: 'Solo administradores pueden crear usuarios' };
                }

                // Validar datos requeridos
                if (!userData.email || !userData.password || !userData.name || !userData.role) {
                    return { success: false, error: 'Email, contraseña, nombre y rol son requeridos' };
                }

                const normalizedRole = userData.role.toLowerCase();
                if (!VALID_GLOBAL_ROLES.includes(normalizedRole)) {
                    return { success: false, error: `Rol inválido. Roles permitidos: ${VALID_GLOBAL_ROLES.join(', ')}` };
                }

                // Delegar creación al backend (usa service role y respeta FK)
                const response = await window.authenticatedFetch('/api/usuarios', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        username: userData.email.split('@')[0],
                        password: userData.password,
                        full_name: userData.name,
                        email: userData.email,
                        phone: userData.phone || null,
                        role: normalizedRole,
                        team: userData.team || null,
                        groups: userData.team ? [userData.team] : []
                    })
                });

                const result = await response.json();
                if (!response.ok || !result.success) {
                    const message = result?.error || 'Error al crear usuario en backend';
                    console.error('❌ Users.create backend error:', message, result);
                    return { success: false, error: message };
                }

                console.log('✅ Usuario creado exitosamente (backend):', result.data);
                return { success: true, data: result.data };
            } catch (err) {
                console.error('❌ Users.create excepción:', err);
                return { success: false, error: err.message || 'Error desconocido al crear usuario' };
            }
        },

        /**
         * Cambiar rol de un usuario
         * 
         * VALIDACIONES:
         * - Solo acepta 'admin' o 'user' (roles globales)
         * - NO acepta roles de entidad (owner, auditor, viewer)
         * - Valida antes de enviar a Supabase
         * 
         * @param {string} userId - ID del usuario
         * @param {string} newRole - Nuevo rol (admin | user)
         * @returns {Promise<{success: boolean, data: *, error: *}>}
         */
        async updateRole(userId, newRole) {
            try {
                // Validación de entrada
                if (!userId || !newRole || typeof newRole !== 'string') {
                    return {
                        success: false,
                        error: 'userId y newRole son requeridos y newRole debe ser string'
                    };
                }

                const normalizedRole = newRole.toLowerCase().trim();

                // Validación contra VALID_GLOBAL_ROLES
                if (!VALID_GLOBAL_ROLES.includes(normalizedRole)) {
                    return {
                        success: false,
                        error: `Rol inválido: "${normalizedRole}". Solo se permiten roles globales: ${VALID_GLOBAL_ROLES.join(', ')}`
                    };
                }

                // Validar que NO sea un rol de entidad (excluir 'auditor' global)
                const ENTITY_ROLES = ['owner', 'viewer']; // 'auditor' es un rol global válido
                if (ENTITY_ROLES.includes(normalizedRole)) {
                    return {
                        success: false,
                        error: `${normalizedRole} es un rol de entidad, no global. Use 'admin', 'user', 'auditor', 'auditor_senior', 'socio', 'cliente'`
                    };
                }

                const client = await getSupabaseClient();
                if (!client) {
                    return { success: false, error: 'Supabase no disponible' };
                }

                const { data, error } = await client
                    .from('users')
                    .update({ role: normalizedRole })
                    .eq('id', userId)
                    .select();

                if (error) {
                    // Log detallado del error
                    console.error('❌ Users.updateRole error completo:', {
                        message: error.message,
                        code: error.code,
                        details: error.details,
                        hint: error.hint
                    });

                    // MANEJO DE ERRORES ESPECÍFICOS
                    // Error 23514: Violación de constraint en BD
                    if (error.code === '23514') {
                        return {
                            success: false,
                            error: `El rol no cumple con los constraints de BD. Asegúrate de usar solo: ${VALID_GLOBAL_ROLES.join(', ')}`
                        };
                    }

                    // Acceso denegado
                    if (error.code === 'PGRST301' || error.code === '42501') {
                        return { success: false, error: 'Acceso denegado: No tienes permiso para cambiar roles' };
                    }

                    // No autorizado
                    if (error.code === '401' || error.message?.includes('401')) {
                        return { success: false, error: 'No autorizado: Necesitas autenticarte' };
                    }

                    // Tabla no existe
                    if (error.code === 'PGRST116' || error.code === '42P01') {
                        return { success: false, error: 'Tabla de usuarios no existe' };
                    }

                    // Datos inválidos
                    if (error.code === '400' || error.message?.includes('400')) {
                        return { success: false, error: `Datos inválidos: ${error.message}` };
                    }

                    // Error genérico
                    return { success: false, error: error.message || 'Error al cambiar rol' };
                }

                console.log(`✅ Rol actualizado para usuario ${userId} → ${normalizedRole}`);
                return { success: true, data: data?.[0] || null };
            } catch (err) {
                console.error('❌ Users.updateRole excepción:', err.message);
                return { success: false, error: err.message };
            }
        },

        /**
         * Activar/desactivar usuario
         * @param {string} userId - ID del usuario
         * @param {boolean} isActive - true para activar, false para desactivar
         * @returns {Promise<{success: boolean, data: *, error: *}>}
         */
        async toggleActive(userId, isActive) {
            try {
                if (!userId || typeof isActive !== 'boolean') {
                    return {
                        success: false,
                        error: 'userId y isActive (boolean) son requeridos'
                    };
                }

                const client = await getSupabaseClient();
                if (!client) {
                    return { success: false, error: 'Supabase no disponible' };
                }

                const { data, error } = await client
                    .from('users')
                    .update({ is_active: isActive })
                    .eq('id', userId)
                    .select();

                if (error) {
                    if (error.code === 'PGRST301') {
                        return { success: false, error: '❌ Acceso denegado (403): No tienes permiso para cambiar estado' };
                    }
                    if (error.code === '401' || error.message?.includes('401')) {
                        return { success: false, error: '❌ No autorizado (401)' };
                    }
                    console.error('❌ Users.toggleActive error:', error);
                    return { success: false, error: error.message || 'Error al cambiar estado' };
                }

                const status = isActive ? 'activado' : 'desactivado';
                console.log(`✅ Usuario ${userId} ${status}`);
                return { success: true, data: data?.[0] || null };
            } catch (err) {
                console.error('❌ Users.toggleActive excepción:', err.message);
                return { success: false, error: err.message };
            }
        },

        /**
         * Validar si el usuario actual puede cambiar roles
         * Basado en su rol actual
         * @returns {Promise<boolean>}
         */
        async canChangeRoles() {
            try {
                // Esperar a que currentUser esté listo
                if (window.currentUserReady) {
                    await window.currentUserReady;
                }

                if (!window.currentUser || !window.currentUser.role) {
                    return false;
                }

                const userRole = window.currentUser.role;

                // Solo admins pueden cambiar roles
                return userRole === 'admin';
            } catch (err) {
                console.error('❌ Users.canChangeRoles ERROR:', err);
                return false;
            }
        },

        /**
         * Validar si el usuario actual puede cambiar estado (activo/inactivo)
         * @returns {Promise<boolean>}
         */
        async canChangeStatus() {
            try {
                // Esperar a que currentUser esté listo
                if (window.currentUserReady) {
                    await window.currentUserReady;
                }

                if (!window.currentUser || !window.currentUser.role) {
                    return false;
                }

                const userRole = window.currentUser.role;

                // Solo admins pueden cambiar estado
                return userRole === 'admin';
            } catch (err) {
                console.error('❌ Users.canChangeStatus ERROR:', err);
                return false;
            }
        },

        /**
         * MÉTODO CRÍTICO: Obtener usuario actual autenticado
         * 
         * Este método:
         * 1. Lee auth.getUser() para obtener el uid
         * 2. Consulta public.users para obtener el perfil completo
         * 3. Normaliza el role (trim + lowercase)
         * 4. Valida is_active
         * 5. Setea window.currentUser
         * 
         * @returns {Promise<{success: boolean, data: object|null, error?: string}>}
         */
        async getCurrent() {
            try {
                const client = await getSupabaseClient();
                if (!client) {
                    const error = 'Cliente Supabase no disponible';
                    console.error('❌ Users.getCurrent:', error);
                    return { success: false, data: null, error };
                }

                // PASO 1: Obtener usuario autenticado de Supabase Auth
                const { data: { user }, error: authError } = await client.auth.getUser();

                if (authError) {
                    console.error('❌ Users.getCurrent - Error de autenticación:', authError.message);
                    return { success: false, data: null, error: authError.message };
                }

                if (!user || !user.id) {
                    const error = 'No hay usuario autenticado';
                    console.warn('⚠️ Users.getCurrent:', error);
                    return { success: false, data: null, error };
                }

                console.log(`🔍 Users.getCurrent: Buscando perfil para uid=${user.id}`);

                // PASO 2: Consultar tabla public.users
                const { data: profile, error: dbError } = await client
                    .from('users')
                    .select('*')
                    .eq('id', user.id)
                    .single();

                if (dbError) {
                    // Si la tabla no existe, crear perfil básico desde auth
                    if (handleTableNotFound(dbError, 'users')) {
                        const basicProfile = {
                            id: user.id,
                            email: user.email,
                            name: user.email?.split('@')[0] || 'Usuario',
                            role: 'user',
                            is_active: true
                        };
                        console.warn('⚠️ Tabla users no existe, usando perfil básico');
                        window.currentUser = basicProfile;
                        return { success: true, data: basicProfile };
                    }

                    const error = `Usuario ${user.email} no existe en tabla public.users. Contacta al administrador.`;
                    console.error('❌ Users.getCurrent:', error, dbError);
                    return { success: false, data: null, error };
                }

                if (!profile) {
                    const error = `Usuario ${user.email} no encontrado en base de datos. Contacta al administrador.`;
                    console.error('❌ Users.getCurrent:', error);
                    return { success: false, data: null, error };
                }

                // PASO 3: Normalizar y validar role
                if (!profile.role) {
                    const error = 'Usuario sin rol asignado. Contacta al administrador.';
                    console.error('❌ Users.getCurrent:', error);
                    return { success: false, data: null, error };
                }

                profile.role = String(profile.role).trim().toLowerCase();

                // VALIDAR que el rol sea válido (incluyendo todos los roles permitidos)
                if (!VALID_GLOBAL_ROLES.includes(profile.role)) {
                    console.warn(`⚠️ Rol "${profile.role}" no está en VALID_GLOBAL_ROLES, pero se permite para compatibilidad`);
                    // No retornar error, permitir el rol para compatibilidad
                }

                // PASO 4: Validar is_active
                if (profile.is_active === false) {
                    const error = 'Usuario inactivo. Contacta al administrador.';
                    console.error('❌ Users.getCurrent:', error);
                    return { success: false, data: null, error };
                }

                // PASO 4.5: Agregar alias 'name' para compatibilidad
                // La BD usa 'full_name', pero el código usa 'name'
                profile.name = profile.full_name || profile.username || profile.email?.split('@')[0] || 'Usuario';

                // PASO 4: Setear window.currentUser
                window.currentUser = profile;
                console.log(`✅ Users.getCurrent: Usuario cargado - ${profile.name} (${profile.role})`);

                // PASO 4.5: Invalidar TODAS las cachés para forzar actualización
                try {
                    sessionStorage.removeItem('userUI');
                    sessionStorage.removeItem('usersCache');
                    console.log('🗑️ Caché de userUI y usersCache eliminadas para forzar actualización');
                } catch (e) {
                    console.warn('⚠️ No se pudo eliminar caché:', e.message);
                }

                return { success: true, data: profile };
            } catch (err) {
                const error = `Error inesperado: ${err.message}`;
                console.error('❌ Users.getCurrent excepción:', err);
                return { success: false, data: null, error };
            }
        },

        /**
         * Actualizar información de un usuario (nombre, email, rol, equipo)
         * @param {string} userId - ID del usuario a actualizar
         * @param {object} userData - Datos a actualizar (name, email, role, team)
         * @returns {Promise<{success: boolean, data: *, error: *}>}
         */
        async update(userId, userData) {
            try {
                // Validación de entrada
                if (!userId || !userData || typeof userData !== 'object') {
                    return {
                        success: false,
                        error: 'userId y userData son requeridos'
                    };
                }

                const client = await getSupabaseClient();
                if (!client) {
                    return { success: false, error: 'Supabase no disponible' };
                }

                // Verificar permisos de administrador
                if (window.currentUserReady) {
                    await window.currentUserReady;
                }

                if (!window.currentUser || !window.currentUser.role) {
                    return { success: false, error: 'Usuario no autenticado' };
                }

                const userRole = window.currentUser.role;

                // Solo admins pueden actualizar usuarios
                if (userRole !== 'admin') {
                    return { success: false, error: 'Solo administradores pueden actualizar usuarios' };
                }

                // Preparar datos para actualizar
                const updateData = {};
                
                if (userData.name !== undefined) {
                    updateData.full_name = userData.name;
                }
                
                if (userData.email !== undefined) {
                    updateData.email = userData.email;
                }
                
                if (userData.role !== undefined) {
                    const normalizedRole = userData.role.toLowerCase().trim();
                    
                    // Validar rol
                    if (!VALID_GLOBAL_ROLES.includes(normalizedRole)) {
                        return {
                            success: false,
                            error: `Rol inválido: "${normalizedRole}". Solo se permiten roles globales: ${VALID_GLOBAL_ROLES.join(', ')}`
                        };
                    }
                    
                    updateData.role = normalizedRole;
                }
                
                if (userData.team !== undefined) {
                    // Obtener metadata existente y fusionar con el nuevo team
                    const { data: currentUser } = await client
                        .from('users')
                        .select('raw_user_meta_data')
                        .eq('id', userId)
                        .single();
                    
                    const existingMetadata = currentUser?.raw_user_meta_data || {};
                    updateData.raw_user_meta_data = {
                        ...existingMetadata,
                        team: userData.team
                    };
                }

                // Si no hay datos para actualizar, retornar éxito
                if (Object.keys(updateData).length === 0) {
                    return { success: true, data: null, error: 'No hay datos para actualizar' };
                }

                console.log(`🔄 Actualizando usuario ${userId} con:`, updateData);

                // Obtener token de autenticación
                const { data: { session } } = await client.auth.getSession();
                if (!session?.access_token) {
                    return { success: false, error: 'No hay sesión activa' };
                }

                // Usar el endpoint correcto del servidor
                const response = await window.authenticatedFetch(`/api/usuarios/${userId}`, {
                    method: 'PUT',
                    headers: {
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify(updateData)
                });

                if (!response.ok) {
                    const errorData = await response.json().catch(() => ({}));
                    return { success: false, error: errorData.error || `Error ${response.status}` };
                }

                const data = await response.json();
                console.log(`✅ Usuario ${userId} actualizado correctamente`);
                return { success: true, data: data.data };
            } catch (err) {
                console.error('❌ Users.update excepción:', err.message);
                return { success: false, error: err.message };
            }
        },

        /**
         * Restablecer contraseña de un usuario (solo admins)
         * @param {string} userId - ID del usuario
         * @param {string} newPassword - Nueva contraseña (mínimo 6 caracteres)
         * @returns {Promise<{success: boolean, data: *, error: *}>}
         */
        async resetPassword(userId, newPassword) {
            try {
                // Validación de entrada
                if (!userId || !newPassword) {
                    return {
                        success: false,
                        error: 'userId y newPassword son requeridos'
                    };
                }

                if (newPassword.length < 6) {
                    return {
                        success: false,
                        error: 'La contraseña debe tener al menos 6 caracteres'
                    };
                }

                const client = await getSupabaseClient();
                if (!client) {
                    return { success: false, error: 'Supabase no disponible' };
                }

                // Verificar permisos de administrador
                if (window.currentUserReady) {
                    await window.currentUserReady;
                }

                if (!window.currentUser || !window.currentUser.role) {
                    return { success: false, error: 'Usuario no autenticado' };
                }

                const userRole = window.currentUser.role;

                // Solo admins pueden restablecer contraseñas
                if (userRole !== 'admin') {
                    return { success: false, error: 'Solo administradores pueden restablecer contraseñas' };
                }

                // Obtener token de autenticación
                const { data: { session } } = await client.auth.getSession();
                if (!session?.access_token) {
                    return { success: false, error: 'No hay sesión activa' };
                }

                console.log(`🔐 Restableciendo contraseña para usuario ${userId}...`);

                const response = await window.authenticatedFetch(`/api/users/${userId}/reset-password`, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({ newPassword })
                });

                if (!response.ok) {
                    const errorData = await response.json().catch(() => ({}));
                    return { success: false, error: errorData.error || `Error ${response.status}` };
                }

                const data = await response.json();
                console.log(`✅ Contraseña restablecida para usuario ${userId}`);

                return { success: true, data: data };

            } catch (err) {
                console.error('❌ Users.resetPassword excepción:', err.message);
                return { success: false, error: err.message };
            }
        },

        /**
         * Obtener lista de usuarios según permisos del usuario actual
         * Usuarios con rol admin ven todos los usuarios
         * Usuarios con otros roles ven solo usuarios de su grupo
         * @returns {Promise<{success: boolean, data: Array}>}
         */
        async getAccessibleUsers() {
            try {
                const allUsers = await this.getAll();
                if (!allUsers.success) return allUsers;

                // Esperar a que currentUser esté listo
                if (window.currentUserReady) {
                    await window.currentUserReady;
                }

                if (!window.currentUser) {
                    console.warn('⚠️ Users.getAccessibleUsers: window.currentUser no disponible');
                    return allUsers; // Retornar todos si no hay perfil
                }

                const userRole = window.currentUser.role;

                console.log('🔍 Debug getAccessibleUsers:', {
                    currentUserRole: userRole,
                    isAdmin: userRole === 'admin',
                    totalUsersFromDB: allUsers.data?.length || 0,
                    allUsers: allUsers.data?.map(u => ({ id: u.id, email: u.email, role: u.role, is_active: u.is_active })) || []
                });

                // Administrador ve todos
                if (userRole === 'admin') {
                    console.log('✅ User is admin, returning all users');
                    return allUsers;
                }

                // Auditor Senior ve usuarios no-admin
                if (userRole === 'auditor_senior') {
                    console.log('✅ User is auditor_senior, filtering out admin users');
                    const filtered = (allUsers.data || []).filter(u => {
                        const userRoleNormalized = String(u.role || '').trim().toLowerCase();
                        return userRoleNormalized !== 'admin';
                    });
                    console.log(`🔍 Auditor Senior: ${filtered.length} usuarios (admins excluidos)`);
                    return { success: true, data: filtered };
                }

                // Otros roles ven solo su grupo (si aplica)
                const userGroup = window.currentUser.groups?.[0] || window.currentUser.group;
                if (!userGroup) {
                    return allUsers; // Si no hay grupo, ver todos
                }

                const filtered = (allUsers.data || []).filter(u => {
                    const uGroups = Array.isArray(u.groups) ? u.groups : (u.group ? [u.group] : []);
                    return uGroups.includes(userGroup);
                });

                return { success: true, data: filtered };
            } catch (err) {
                console.error('❌ Users.getAccessibleUsers:', err.message);
                return { success: true, data: [] };
            }
        }
    };

    /**
     * Módulo: Notificaciones
     * ✅ Tolera tabla inexistente: retorna [] sin error
     */
    const NotificationsModule = {
        async getAll() {
            try {
                const client = await getSupabaseClient();
                if (!client) return { success: true, data: [] };

                const { data, error } = await client.from('notifications').select('*');

                if (error) {
                    if (handleTableNotFound(error, 'notifications')) {
                        return { success: true, data: [] };
                    }
                    throw error;
                }
                return { success: true, data: data || [] };
            } catch (err) {
                console.warn('⚠️ Notifications.getAll:', err.message);
                return { success: true, data: [] };
            }
        }
    };

    /**
     * Módulo: Auditoría
     * ✅ Tolera tabla inexistente: retorna [] sin error
     */
    const AuditModule = {
        async getAll() {
            try {
                // 1) Prefer backend endpoint (service role, sin RLS)
                try {
                    const queryParams = new URLSearchParams({ limit: '400' });
                    console.log('📡 Audit.getAll: Intentando backend /api/audit/logs...');
                    const response = await window.authenticatedFetch(`/api/audit/logs?${queryParams.toString()}`);

                    if (response.ok) {
                        const result = await response.json();
                        console.log('✅ Backend /api/audit/logs OK:', result);
                        if (result?.success && Array.isArray(result.data)) {
                            return { success: true, data: result.data };
                        }
                        console.warn('⚠️ /api/audit/logs respondió sin éxito:', result);
                    } else {
                        console.warn('⚠️ /api/audit/logs respondió con error HTTP:', response.status);
                    }
                } catch (backendError) {
                    console.warn('⚠️ No se pudo obtener audit logs desde backend:', backendError.message);
                }

                // 2) Fallback a Supabase directo (respetará RLS)
                console.log('⚠️ Backend /api/audit/logs falló, usando fallback a Supabase');
                const client = await getSupabaseClient();
                if (!client) return { success: true, data: [] };

                const { data, error } = await client.from('audit_logs').select('*');

                if (error) {
                    if (handleTableNotFound(error, 'audit_logs')) {
                        return { success: true, data: [] };
                    }
                    throw error;
                }
                console.log('✅ Fallback a Supabase directo OK:', data?.length || 0, 'registros');
                return { success: true, data: data || [] };
            } catch (err) {
                console.warn('⚠️ Audit.getAll:', err.message);
                return { success: true, data: [] };
            }
        }
    };

    /**
     * ==========================================
     * API GLOBAL CENTRALIZADA (NUNCA SERÁ UNDEFINED)
     * ==========================================
     */

    /**
     * Helper: Crear stub defensivo para módulos adicionales
     * Asegura que TODOS los módulos tengan métodos consistentes
     */
    function createTableModule(tableName) {
        return {
            async getAll() {
                try {
                    const client = await getSupabaseClient();
                    if (!client) return { success: false, error: 'Supabase client no disponible', data: [] };

                    const { data, error } = await client.from(tableName).select('*');

                    if (error) {
                        console.error(`❌ ${tableName}.getAll ERROR:`, error);
                        if (handleTableNotFound(error, tableName)) {
                            return { success: false, error: `Tabla "${tableName}" no existe`, data: [] };
                        }
                        return { success: false, error: error.message, data: [] };
                    }
                    console.log(`✅ ${tableName}.getAll SUCCESS:`, data?.length || 0, 'registros');
                    return { success: true, data: data || [] };
                } catch (err) {
                    console.error(`❌ ${tableName}.getAll EXCEPTION:`, err);
                    return { success: false, error: err.message, data: [] };
                }
            },

            async getById(id) {
                try {
                    const client = await getSupabaseClient();
                    if (!client) return { success: true, data: null };

                    const { data, error } = await client.from(tableName).select('*').eq('id', id).single();
                    if (error) {
                        if (handleTableNotFound(error, tableName)) {
                            return { success: true, data: null };
                        }
                        throw error;
                    }
                    return { success: true, data };
                } catch (err) {
                    console.warn(`⚠️ ${tableName}.getById:`, err.message);
                    return { success: true, data: null };
                }
            },

            async create(record) {
                try {
                    const client = await getSupabaseClient();
                    if (!client) return { success: false, error: 'Supabase client no disponible' };

                    // Reintentar quitando columnas que no existen en la tabla (PGRST204)
                    let payload = { ...record };
                    const maxAttempts = Object.keys(payload).length + 1;

                    for (let attempt = 0; attempt < maxAttempts; attempt++) {
                        const { data, error } = await client.from(tableName).insert([payload]).select();

                        if (!error) {
                            console.log(`✅ ${tableName}.create SUCCESS:`, data?.[0]);
                            return { success: true, data: data?.[0] || payload };
                        }

                        // PGRST204: columna no existe en el schema cache -> quitarla y reintentar
                        const missingColMatch = error.code === 'PGRST204'
                            ? (error.message || '').match(/'([^']+)' column/)
                            : null;

                        if (missingColMatch && missingColMatch[1] && missingColMatch[1] in payload) {
                            console.warn(`⚠️ ${tableName}.create: columna "${missingColMatch[1]}" no existe, reintentando sin ella`);
                            delete payload[missingColMatch[1]];
                            continue;
                        }

                        console.error(`❌ ${tableName}.create ERROR:`, error);
                        if (handleTableNotFound(error, tableName)) {
                            return { success: false, error: `Tabla "${tableName}" no existe` };
                        }
                        return { success: false, error: error.message };
                    }

                    return { success: false, error: 'No se pudo insertar el registro' };
                } catch (err) {
                    console.error(`❌ ${tableName}.create EXCEPTION:`, err);
                    return { success: false, error: err.message };
                }
            },

            async update(id, updates) {
                try {
                    const client = await getSupabaseClient();
                    if (!client) return { success: true, data: updates };

                    const { data, error } = await client.from(tableName).update(updates).eq('id', id).select();
                    if (error) {
                        if (handleTableNotFound(error, tableName)) {
                            return { success: true, data: updates };
                        }
                        throw error;
                    }
                    return { success: true, data: data?.[0] || updates };
                } catch (err) {
                    console.warn(`⚠️ ${tableName}.update:`, err.message);
                    return { success: true, data: updates };
                }
            },

            async delete(id) {
                try {
                    const client = await getSupabaseClient();
                    if (!client) return { success: true };

                    const { error } = await client.from(tableName).delete().eq('id', id);
                    if (error) {
                        if (handleTableNotFound(error, tableName)) {
                            return { success: true };
                        }
                        throw error;
                    }
                    return { success: true };
                } catch (err) {
                    console.warn(`⚠️ ${tableName}.delete:`, err.message);
                    return { success: true };
                }
            }
        };
    }

    window.API = {
        // === Sesión y Autenticación ===
        login,
        getSession,
        getMyProfile,
        signOut,
        logAuditEvent,
        logAction,
        supabase: window.supabaseClient || null, // Cliente Supabase directo si lo necesitan

        // === Módulos de datos - SIEMPRE EXISTEN, NUNCA UNDEFINED ===
        // Módulos principales (predefinidos)
        Entities: EntitiesModule,
        EntityUsers: EntityUsersModule,
        Commitments: Commitments,
        Users: UsersModule,
        Notifications: NotificationsModule,
        Audit: AuditModule,

        // === Módulos adicionales (stubs defensivos) ===
        // Para tablas que podrían no existir aún
        Groups: createTableModule('groups'),
        Teams: createTableModule('teams'),
        TeamMembers: createTableModule('team_members'),
        Events: createTableModule('events'),
        Records: createTableModule('records'),
        Permissions: createTableModule('permissions'),
        Roles: createTableModule('roles'),
        Logs: createTableModule('logs'),
        Settings: createTableModule('settings'),
        Templates: createTableModule('templates'),
        Reports: createTableModule('reports'),

        // === HELPERS DEFENSIVOS DE ROLES Y PERMISOS ===
        /**
         * Verificar si el usuario tiene un rol específico
         * @param {string|Array} requiredRole - Rol o array de roles requeridos
         * @returns {Promise<boolean>}
         */
        async hasRole(requiredRole) {
            try {
                // Esperar a que currentUser esté listo
                if (window.currentUserReady) {
                    await window.currentUserReady;
                }

                if (!window.currentUser || !window.currentUser.role) {
                    return false;
                }

                const userRole = window.currentUser.role.toLowerCase().trim();

                if (typeof requiredRole === 'string') {
                    return userRole === requiredRole.toLowerCase().trim();
                }

                if (Array.isArray(requiredRole)) {
                    return requiredRole.some(r => userRole === r.toLowerCase());
                }

                return false;
            } catch (err) {
                console.warn('⚠️ API.hasRole:', err.message);
                return false;
            }
        },

        /**
         * Verificar si el usuario puede acceder a usuarios
         * @returns {Promise<boolean>}
         */
        async canAccessUsers() {
            try {
                // Esperar a que currentUser esté listo
                if (window.currentUserReady) {
                    await window.currentUserReady;
                }

                if (!window.currentUser || !window.currentUser.role) {
                    console.warn('⚠️ canAccessUsers: window.currentUser no disponible');
                    return false;
                }

                const userRole = window.currentUser.role;
                console.log(`🔍 canAccessUsers: Verificando rol "${userRole}"`);

                // Solo admin puede acceder al módulo de usuarios
                const hasAccess = userRole === 'admin';

                console.log(`${hasAccess ? '✅' : '🔒'} canAccessUsers: ${hasAccess ? 'PERMITIDO' : 'DENEGADO'} para rol "${userRole}"`);

                return hasAccess;
            } catch (err) {
                console.error('❌ API.canAccessUsers ERROR:', err);
                return false;
            }
        },

        /**
         * Verificar si el usuario puede acceder a entidades
         * @returns {Promise<boolean>}
         */
        async canAccessEntities() {
            try {
                // Esperar a que currentUser esté listo
                if (window.currentUserReady) {
                    await window.currentUserReady;
                }

                if (!window.currentUser || !window.currentUser.role) {
                    console.warn('⚠️ canAccessEntities: window.currentUser no disponible');
                    return false;
                }

                const userRole = window.currentUser.role;

                // Admin y user pueden acceder al módulo de entidades (RLS filtra)
                return userRole === 'admin' || userRole === 'user';
            } catch (err) {
                console.error('❌ API.canAccessEntities ERROR:', err);
                return false;
            }
        },

        /**
         * Verificar si el usuario puede acceder a compromisos
         * @returns {Promise<boolean>}
         */
        async canAccessCommitments() {
            try {
                // Esperar a que currentUser esté listo
                if (window.currentUserReady) {
                    await window.currentUserReady;
                }

                if (!window.currentUser || !window.currentUser.role) {
                    console.warn('⚠️ canAccessCommitments: window.currentUser no disponible');
                    return false;
                }

                const userRole = window.currentUser.role;

                // Admin y user pueden acceder al módulo de compromisos (RLS filtra)
                return userRole === 'admin' || userRole === 'user';
            } catch (err) {
                console.error('❌ API.canAccessCommitments ERROR:', err);
                return false;
            }
        },

        /**
             * Verificar si el usuario puede acceder a un módulo específico
             * @param {string} moduleName - Nombre del módulo (usuarios, entidades, compromisos, etc)
             * @returns {Promise<boolean>}
             */
        async canAccessModule(moduleName) {
            try {
                if (!moduleName) return false;
                const method = `canAccess${moduleName.charAt(0).toUpperCase() + moduleName.slice(1)}`;
                if (this[method] && typeof this[method] === 'function') {
                    return await this[method]();
                }
                console.warn(`⚠️ Método ${method} no existe para validar acceso`);
                return false;
            } catch (err) {
                console.warn(`⚠️ API.canAccessModule(${moduleName}):`, err.message);
                return false;
            }
        },

        /**
         * Obtener el rol actual del usuario
         * @returns {Promise<string|null>}
         */
        async getCurrentRole() {
            try {
                // Esperar a que currentUser esté listo
                if (window.currentUserReady) {
                    await window.currentUserReady;
                }

                return window.currentUser?.role || null;
            } catch (err) {
                console.error('❌ API.getCurrentRole ERROR:', err);
                return null;
            }
        },

        /**
         * Obtener el nombre del usuario actual
         * @returns {Promise<string|null>}
         */
        async getCurrentUserName() {
            try {
                // Esperar a que currentUser esté listo
                if (window.currentUserReady) {
                    await window.currentUserReady;
                }

                if (!window.currentUser) {
                    return null;
                }

                return window.currentUser.full_name || window.currentUser.name || window.currentUser.email || null;
            } catch (err) {
                console.error('❌ API.getCurrentUserName ERROR:', err);
                return null;
            }
        },

        /**
         * Obtener módulo dinámico por nombre de tabla
         * Uso: window.API.getModule('mi_tabla').getAll()
         */
        getModule(tableName) {
            if (!tableName || typeof tableName !== 'string') {
                console.warn('⚠️ getModule: tableName debe ser string');
                return createTableModule('invalid');
            }
            // Si ya existe el módulo, devolverlo
            if (this[tableName]) {
                return this[tableName];
            }
            // Si no existe, crear dinámicamente
            return createTableModule(tableName);
        },

        // === Funciones auxiliares de UI ===
        showError(message, containerId = 'alertContainer') {
            const container = document.getElementById(containerId);
            if (!container) {
                console.error('❌ Container no encontrado:', containerId);
                alert(message);
                return;
            }
            container.innerHTML = `
                        <div class="alert alert-danger alert-dismissible fade show" role="alert">
                            <i class="bi bi-exclamation-triangle"></i> ${message}
                            <button type="button" class="btn-close" data-bs-dismiss="alert"></button>
                        </div>
                    `;
            setTimeout(() => { container.innerHTML = ''; }, 5000);
        },

        showSuccess(message, containerId = 'alertContainer') {
            const container = document.getElementById(containerId);
            if (!container) {
                console.error('❌ Container no encontrado:', containerId);
                alert(message);
                return;
            }
            container.innerHTML = `
                        <div class="alert alert-success alert-dismissible fade show" role="alert">
                            <i class="bi bi-check-circle"></i> ${message}
                            <button type="button" class="btn-close" data-bs-dismiss="alert"></button>
                        </div>
                    `;
            setTimeout(() => { container.innerHTML = ''; }, 3000);
        },

        showLoading(show, containerId = 'loadingContainer') {
            const container = document.getElementById(containerId);
            if (!container) return;
            if (show) {
                container.innerHTML = `
                            <div class="text-center my-4">
                                <div class="spinner-border text-primary" role="status">
                                    <span class="visually-hidden">Cargando...</span>
                                </div>
                                <p class="mt-2">Cargando datos...</p>
                            </div>
                        `;
                container.style.display = 'block';
            } else {
                container.innerHTML = '';
                container.style.display = 'none';
            }
        }
    };

    console.log('✅ api-client.js: API Client inicializado (window.API SIEMPRE disponible)');
    console.log('   Módulos predefinidos:', ['Entities', 'Commitments', 'Users', 'Notifications', 'Audit'].join(', '));
    console.log('   Módulos stub adicionales:', ['Groups', 'Teams', 'Permissions', 'Roles', 'Logs', 'Settings', 'Templates', 'Reports'].join(', '));
    console.log('   Helpers de permisos:', ['hasRole()', 'canAccessUsers()', 'getCurrentRole()', 'getCurrentUserName()'].join(', '));
    console.log('   Métodos genéricos: window.API.getModule("tabla_nombre")');

    /**
     * ==========================================
     * INICIALIZACIÓN DE window.currentUser
     * ==========================================
     * 
     * IMPORTANTE: window.currentUser y window.currentUserReady
     * se inicializan EXCLUSIVAMENTE en auth-guard.js
     * dentro de la función protectPage().
     * 
     * NO se inicializan automáticamente aquí para evitar
     * condiciones de carrera y problemas de arquitectura.
     */
    if (typeof window.currentUser === 'undefined') {
        window.currentUser = null;
    }

    console.log('✅ api-client.js: Listo. window.currentUser se cargará desde auth-guard.js');

})();
