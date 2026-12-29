
// Dashboard functionality for CFE INSIGHT
// This file contains all dashboard-specific JavaScript functions

// Navigation function for dashboard buttons
function navigateTo(page) {
    console.log('🔍 Navegando a:', page);
    const restrictedForAuditor = ['Usuarios'];
    const allowedForAuditorSenior = ['Entidades', 'Grupos'];

    // Permitir acceso a Auditor Senior a Entidades y Grupos
    if (window.currentUser?.role === 'auditor_senior' && allowedForAuditorSenior.includes(page)) {
        console.log(`✅ Acceso permitido para Auditor Senior a: ${page}`);
        // Continuar con la navegación normal
    }
    // Bloquear navegación a opciones restringidas para rol auditor básico
    else if (window.currentUser?.role === 'auditor' && restrictedForAuditor.includes(page)) {
        console.warn(`🚫 Acceso denegado para auditor a: ${page}`);
        if (typeof showError === 'function') {
            showError('No tienes permiso para acceder a esta sección');
        }
        return;
    }

    // All pages are in the same directory as dashboard.html
    const pageMap = {
        'Registro': 'registros.html',
        'Reportes': 'registros.html',
        'Calendario': 'calendario.html',
        'Entidades': 'entidades.html',
        'Usuarios': 'usuarios.html',
        'Grupos': 'grupos.html',
        'Compromisos': 'compromisos.html',
        'Chat': 'chat.html',
        'Ayuda': 'ayuda.html'
    };

    if (pageMap[page]) {
        console.log('🎯 Ruta encontrada:', pageMap[page]);
        console.log('📍 URL actual:', window.location.href);

        // Try different navigation methods
        try {
            window.location.href = pageMap[page];
        } catch (error) {
            console.error('❌ Error en navegación:', error);
            // Fallback: try with full path
            window.location.href = window.location.origin + '/pages/' + pageMap[page];
        }
    } else {
        console.warn('❌ Página no encontrada:', page);
    }
}

// Initialize dashboard when page loads
function initializeDashboard() {
    // First, restore user session if exists
    restoreUserSession().then(() => {
        // Then load dashboard data
        loadDashboardData();
        setupEventListeners();
        updateDashboardUI();

        // Start auto-update for active users
        startActiveUsersAutoUpdate();

        // Initialize charts after a short delay to ensure data is loaded
        setTimeout(() => {
            if (typeof initializeCharts === 'function') {
                initializeCharts();
            }
        }, 500);
    });
}

// Restore user session from Supabase on page load
async function restoreUserSession() {
    try {
        console.log('🔄 Restaurando sesión de usuario...');
        console.log('🔍 API disponible:', !!window.API);
        console.log('🔍 API.getSession:', typeof window.API?.getSession);
        console.log('🔍 API.getMyProfile:', typeof window.API?.getMyProfile);

        // Get current session from Supabase
        const session = await API.getSession();
        console.log('🔍 Session result:', session);
        if (!session) {
            console.log('ℹ️ No hay sesión activa en Supabase');
            return;
        }

        // Get user profile
        const profile = await API.getMyProfile();
        console.log('🔍 Profile result:', profile);
        if (!profile) {
            console.log('ℹ️ No se pudo obtener perfil de usuario');
            return;
        }

        // Restore window.currentUser
        window.currentUser = profile;
        console.log('✅ Sesión restaurada para:', profile.username);
        console.log('🔍 window.currentUser ahora:', window.currentUser);

        // Register current session as active
        await registerCurrentSession();

    } catch (error) {
        console.error('❌ Error restaurando sesión:', error);
    }
}

// Auto-update active users count
let activeUsersInterval = null;

function startActiveUsersAutoUpdate() {
    if (window.currentUser?.role === 'cliente') return;
    // Clear existing interval if any
    if (activeUsersInterval) {
        clearInterval(activeUsersInterval);
    }

    // Update every 60 seconds (more reasonable)
    activeUsersInterval = setInterval(async () => {
        console.log('🔄 Auto-actualizando usuarios activos...');
        await updateActiveUsersCount();
    }, 60000); // 60 seconds

    console.log('✅ Auto-update activado (cada 60 segundos)');
}

function stopActiveUsersAutoUpdate() {
    if (activeUsersInterval) {
        clearInterval(activeUsersInterval);
        activeUsersInterval = null;
        console.log('⏹️ Auto-update detenido');
    }
}

// Update only the active users count (not full dashboard)
async function updateActiveUsersCount() {
    try {
        // Register current session first
        await registerCurrentSession();

        // Get currently logged-in users
        const loggedInUsers = await getCurrentlyLoggedInUsers();
        const activeUsers = loggedInUsers.length;

        // Update UI
        const activeUsersElement = document.getElementById('activeUsersCount');
        if (activeUsersElement) {
            const oldValue = activeUsersElement.textContent;
            activeUsersElement.textContent = activeUsers;

            // Add animation if value changed
            if (oldValue !== activeUsers.toString()) {
                activeUsersElement.style.animation = 'none';
                setTimeout(() => {
                    activeUsersElement.style.animation = 'fadeInUp 0.5s ease-out';
                }, 10);

                console.log(`📊 Usuarios activos actualizado: ${oldValue} → ${activeUsers}`);
            }
        }

        return activeUsers;
    } catch (error) {
        console.error('❌ Error actualizando conteo de usuarios activos:', error);
        return 0;
    }
}

// Register current user session if not already logged
async function registerCurrentSession() {
    try {
        if (!window.currentUser?.username) {
            console.warn('⚠️ No hay usuario actual para registrar sesión');
            return false;
        }

        console.log('🔄 Verificando sesión para:', window.currentUser.username);

        // Check if already registered recently (last 10 minutes)
        const auditResponse = API?.Audit?.getAll
            ? await API.Audit.getAll()
            : { success: false, data: [] };

        if (!auditResponse?.success) {
            console.warn('⚠️ No se pudieron obtener audit logs para verificar sesión');
            return false;
        }

        const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000);
        const existingLogin = auditResponse.data.find(record => {
            const isLogin = record.action === 'login' ||
                record.activity_type === 'login';
            const isRecent = new Date(record.created_at) >= tenMinutesAgo;
            const isCurrentUser = record.username === window.currentUser.username;
            return isLogin && isRecent && isCurrentUser;
        });

        if (existingLogin) {
            console.log('✅ Sesión ya registrada recientemente para:', window.currentUser.username);
            return true;
        }

        // Register current session
        console.log('🔄 Registrando nueva sesión para:', window.currentUser.username);
        const result = await API?.logAuditEvent?.('login', {
            email: window.currentUser.email,
            success: true,
            login_time: new Date().toISOString(),
            session_type: 'page_reload_restored'
        });

        if (result?.success) {
            console.log('✅ Sesión restaurada y registrada en audit_logs para:', window.currentUser.username);
            return true;
        } else {
            console.warn('⚠️ No se pudo registrar sesión restaurada:', result?.error);
            return false;
        }

    } catch (error) {
        console.error('❌ Error registrando sesión actual:', error);
        return false;
    }
}

// Get currently logged-in users from recent activities
async function getCurrentlyLoggedInUsers() {
    console.log('🔍 Buscando usuarios con sesión activa...');
    console.log('🔍 window.currentUser actual:', window.currentUser);
    console.log('🔍 API disponible:', !!window.API);
    console.log('🔍 API.Audit:', !!window.API?.Audit);

    try {
        // Get audit logs (this module exists)
        const auditResponse = API?.Audit?.getAll
            ? await API.Audit.getAll()
            : { success: false, data: [] };

        console.log('🔍 Audit response:', auditResponse);

        if (!auditResponse?.success) {
            console.warn('⚠️ No se pudieron obtener audit logs:', auditResponse);
            return [];
        }

        const auditLogs = auditResponse.data || [];
        console.log(`📊 Audit logs encontrados: ${auditLogs.length}`);

        if (auditLogs.length > 0) {
            console.log('📊 Primeros 3 registros:', auditLogs.slice(0, 3));
        }

        // Filter for login activities in the last 2 hours (more generous)
        const now = new Date();
        const twoHoursAgo = new Date(now.getTime() - 2 * 60 * 60 * 1000);

        // Track user sessions
        const userSessions = new Map(); // username -> { lastLogin, lastLogout }

        auditLogs.forEach(record => {
            const timestampField = record.timestamp || record.created_at;
            if (!timestampField) return;

            const recordDate = new Date(timestampField);
            if (recordDate < twoHoursAgo) return; // Skip very old records

            const username = record.username || record.user_name;
            if (!username) return;

            const isLogin = record.action === 'login' ||
                record.activity_type === 'login' ||
                record.type === 'login' ||
                record.event === 'login';

            const isLogout = record.action === 'logout' ||
                record.activity_type === 'logout' ||
                record.type === 'logout' ||
                record.event === 'logout';

            if (isLogin) {
                const existingSession = userSessions.get(username);
                if (!existingSession || recordDate > existingSession.lastLogin) {
                    userSessions.set(username, {
                        lastLogin: recordDate,
                        lastLogout: existingSession?.lastLogout || null
                    });
                }
            } else if (isLogout) {
                const existingSession = userSessions.get(username);
                if (!existingSession || recordDate > (existingSession.lastLogout || new Date(0))) {
                    userSessions.set(username, {
                        lastLogin: existingSession?.lastLogin || new Date(0),
                        lastLogout: recordDate
                    });
                }
            }
        });

        // Determine active users (login after last logout, or no logout)
        const activeUsers = [];
        userSessions.forEach((session, username) => {
            const isActive = session.lastLogin > (session.lastLogout || new Date(0));
            if (isActive) {
                activeUsers.push(username);
            }
            console.log(`👤 ${username} - Login: ${session.lastLogin}, Logout: ${session.lastLogout}, Activo: ${isActive}`);
        });

        // Fallback: if no active users found from audit logs, try to detect active sessions
        if (activeUsers.length === 0) {
            console.log('⚠️ No se encontraron usuarios activos en audit_logs, usando fallback...');

            // Try to register current session and count it
            const registered = await registerCurrentSession();
            if (registered) {
                // Try again after registering
                const retryResponse = API?.Audit?.getAll
                    ? await API.Audit.getAll()
                    : { success: false, data: [] };

                if (retryResponse?.success && retryResponse.data.length > 0) {
                    // Process the new logs
                    const newLogs = retryResponse.data;
                    const now = new Date();
                    const twoHoursAgo = new Date(now.getTime() - 2 * 60 * 60 * 1000);

                    newLogs.forEach(record => {
                        const timestampField = record.timestamp || record.created_at;
                        if (!timestampField) return;

                        const recordDate = new Date(timestampField);
                        if (recordDate < twoHoursAgo) return;

                        const username = record.username || record.user_name;
                        if (!username) return;

                        const isLogin = record.action === 'login' ||
                            record.activity_type === 'login' ||
                            record.type === 'login' ||
                            record.event === 'login';

                        if (isLogin && !activeUsers.includes(username)) {
                            activeUsers.push(username);
                        }
                    });
                }
            }

            // Last resort: at least count current user
            if (activeUsers.length === 0 && window.currentUser?.username) {
                activeUsers.push(window.currentUser.username);
                console.log('🔄 Último fallback - usuario actual detectado:', window.currentUser.username);
            }
        }

        console.log(`🔍 Usuarios con sesión activa (últimas 2 horas): ${activeUsers.length}`, activeUsers);

        return activeUsers;
    } catch (error) {
        console.error('❌ Error getting currently logged in users:', error);
        return [];
    }
}

// Load dashboard data from API endpoints
async function loadDashboardData() {
    try {
        // Show loading state (NOTA: NO usar loading overlay, causa problemas)
        // showLoading(true);

        // Load entities count
        const entitiesResponse = API?.Entities?.getAll
            ? await API.Entities.getAll()
            : { success: false, data: [] };
        if (!entitiesResponse) {
            console.warn('⚠️ API.Entities no disponible, usando fallback []');
        }
        const totalEntities = entitiesResponse.success && entitiesResponse.data ? entitiesResponse.data.length : 0;
        document.getElementById('totalEntitiesCount').textContent = totalEntities;

        // Load commitments count
        const commitmentsResponse = API?.Commitments?.getAll
            ? await API.Commitments.getAll()
            : { success: false, data: [] };
        if (!commitmentsResponse) {
            console.warn('⚠️ API.Commitments no disponible, usando fallback []');
        }
        const commitmentsData = commitmentsResponse.success && commitmentsResponse.data && Array.isArray(commitmentsResponse.data) ? commitmentsResponse.data : [];
        const activeCommitments = commitmentsData.filter(c => c.status !== 'completed').length;
        document.getElementById('activeCommitmentsCount').textContent = activeCommitments;

        // Actividad reciente (para cliente el filtrado ocurre dentro de loadRecentActivities)
        loadRecentActivities();

        // Usuarios con sesión activa: tarjeta solo para roles internos
        if (window.currentUser?.role === 'cliente') {
            await registerCurrentSession(); // el cliente sigue contando como sesión activa para los internos
            return;
        }

        // Load users count with defensive API access
        const usersResponse = API?.Users?.getAll
            ? await API.Users.getAll()
            : { success: false, data: [] };
        if (!usersResponse) {
            console.warn('⚠️ API.Users.getAll() retornó undefined, usando fallback []');
        }
        const usersData = usersResponse.success && Array.isArray(usersResponse.data) ? usersResponse.data : [];

        // Register current session first
        console.log('🔄 Registrando sesión actual...');
        await registerCurrentSession();

        // Get currently logged-in users from recent activities
        const loggedInUsers = await getCurrentlyLoggedInUsers();
        const activeUsers = loggedInUsers.length;
        const totalUsers = usersData.length;

        document.getElementById('activeUsersCount').textContent = activeUsers;
        document.getElementById('totalUsersCount').textContent = totalUsers;

        // ...

    } catch (error) {
        console.error('Error loading dashboard data:', error);
        showError('Error al cargar los datos del dashboard');
        // API.showLoading(false);
    }
}

// Función para obtener el ID del usuario actual
function getCurrentUserId() {
    try {
        // Intentar obtener desde window.currentUser (usado en dashboard)
        if (window.currentUser && window.currentUser.id) {
            return window.currentUser.id;
        }

        // Intentar obtener desde getUserUI (usado en formularios)
        if (typeof window.getUserUI === 'function') {
            const user = window.getUserUI();
            if (user && user.id) {
                return user.id;
            }
        }

        // Intentar obtener desde sessionStorage
        const sessionUser = sessionStorage.getItem('currentUser');
        if (sessionUser) {
            const parsed = JSON.parse(sessionUser);
            return parsed.id || parsed.user_id || parsed.uid;
        }

        // Intentar obtener desde localStorage
        const localUser = localStorage.getItem('currentUser');
        if (localUser) {
            const parsed = JSON.parse(localUser);
            return parsed.id || parsed.user_id || parsed.uid;
        }

        console.warn('⚠️ No se pudo obtener el ID del usuario');
        return null;
    } catch (error) {
        console.error('❌ Error obteniendo ID del usuario:', error);
        return null;
    }
}

// Initialize dashboard page
async function initializeDashboardPage() {
    console.log('🎬 initializeDashboardPage iniciado');
    try {
        // Show loading state
        showLoading('Cargando dashboard...');

        // Load dashboard data
        await loadDashboardData();

        // Update UI
        updateDashboardUI();

        // Hide loading state
        hideLoading();

        console.log('✅ Dashboard inicializado exitosamente');
    } catch (error) {
        console.error('❌ Error inicializando dashboard:', error);
        showError('Error al cargar el dashboard');
        hideLoading();
    }
}

// Update dashboard UI elements
function updateDashboardUI() {
    // ...
    // Update notification badge
    updateNotificationBadge();

    // Update current month display
    const now = new Date();
    const months = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
        'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
    document.getElementById('currentMonth').textContent = `${months[now.getMonth()]} ${now.getFullYear()}`;
}

// Setup event listeners for dashboard interactions
function setupEventListeners() {
    // Global search
    const searchInput = document.getElementById('globalSearchInput');
    const searchBtn = document.getElementById('globalSearchBtn');

    if (searchInput) {
        searchInput.addEventListener('keypress', function (e) {
            if (e.key === 'Enter') {
                performGlobalSearch();
            }
        });
    }

    if (searchBtn) {
        searchBtn.addEventListener('click', performGlobalSearch);
    }

    // IA Chat
    const iaChatBtn = document.getElementById('iaChatBtn');
    if (iaChatBtn) {
        iaChatBtn.addEventListener('click', toggleIAChat);
    }

    // Notifications
    const notificationBtn = document.getElementById('notificationBtn');
    if (notificationBtn) {
        notificationBtn.addEventListener('click', toggleNotifications);
    }

    // Export buttons
    const exportCommitmentsBtn = document.getElementById('exportCommitmentsBtn');
    const exportEntitiesBtn = document.getElementById('exportEntitiesBtn');

    if (exportCommitmentsBtn) {
        exportCommitmentsBtn.addEventListener('click', () => exportData('commitments'));
    }

    if (exportEntitiesBtn) {
        exportEntitiesBtn.addEventListener('click', () => exportData('entities'));
    }

    // Active users widget -> detail page
    const activeUsersWidget = document.querySelector('.widgets-row .dashboard-widget:nth-of-type(3)');
    if (activeUsersWidget) {
        activeUsersWidget.style.cursor = 'pointer';
        activeUsersWidget.setAttribute('tabindex', '0');
        activeUsersWidget.setAttribute('role', 'button');

        const navigateToActiveSessions = () => {
            window.location.href = 'usuarios-activos.html';
        };

        activeUsersWidget.addEventListener('click', navigateToActiveSessions);
        activeUsersWidget.addEventListener('keypress', (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                navigateToActiveSessions();
            }
        });
    }

    // Close dropdowns when clicking outside
    document.addEventListener('click', function (e) {
        const notificationDropdown = document.getElementById('notificationDropdown');
        const iaChatContainer = document.getElementById('iaChatContainer');

        if (notificationDropdown && !notificationDropdown.contains(e.target) &&
            !document.getElementById('notificationBtn').contains(e.target)) {
            notificationDropdown.classList.remove('show');
        }

        if (iaChatContainer && !iaChatContainer.contains(e.target) &&
            !document.getElementById('iaChatBtn').contains(e.target)) {
            iaChatContainer.classList.remove('show');
        }
    });

    // Page visibility change - update when user returns to tab
    document.addEventListener('visibilitychange', function () {
        if (!document.hidden) {
            console.log('👁️ Usuario regresó a la pestaña - actualizando conteo...');
            updateActiveUsersCount();
        }
    });

    // Before unload - register logout when user closes tab
    window.addEventListener('beforeunload', function () {
        if (window.currentUser?.username) {
            // Use navigator.sendBeacon for reliable logging during page unload
            const logoutData = {
                action: 'logout',
                activity_type: 'logout',
                username: window.currentUser.username,
                email: window.currentUser.email,
                details: {
                    logout_time: new Date().toISOString(),
                    reason: 'tab_closed',
                    session_duration: 'active'
                }
            };

            // Store in sessionStorage as backup
            sessionStorage.setItem('pendingLogout', JSON.stringify(logoutData));
            console.log('🔄 Logout programado al cerrar pestaña');
        }
    });

    // Listen for storage events (when another tab logs out)
    window.addEventListener('storage', function (e) {
        if (e.key === 'pendingLogout') {
            console.log('🔄 Detectado logout en otra pestaña - actualizando conteo...');
            setTimeout(updateActiveUsersCount, 1000); // Update after 1 second
        }
    });

    // Process any pending logout from sessionStorage
    const pendingLogout = sessionStorage.getItem('pendingLogout');
    if (pendingLogout) {
        try {
            const logoutData = JSON.parse(pendingLogout);
            console.log('🔄 Procesando logout pendiente:', logoutData);

            // Register the logout
            API.logAuditEvent('logout', logoutData.details).then(() => {
                sessionStorage.removeItem('pendingLogout');
                updateActiveUsersCount(); // Update immediately
            });
        } catch (error) {
            console.error('❌ Error procesando logout pendiente:', error);
            sessionStorage.removeItem('pendingLogout');
        }
    }
}

// Perform global search using optimized backend endpoint
async function performGlobalSearch() {
    const searchTerm = document.getElementById('globalSearchInput').value.trim();
    if (!searchTerm) return;

    if (searchTerm.length < 2) {
        showError('Ingresa al menos 2 caracteres para buscar');
        return;
    }

    // Show loading state
    const searchBtn = document.getElementById('globalSearchBtn');
    const originalIcon = searchBtn.innerHTML;
    searchBtn.innerHTML = '<i class="bi bi-hourglass-split"></i>';
    searchBtn.disabled = true;

    try {
        showLoading(true);

        const term = searchTerm.toLowerCase();

        // Búsqueda del lado del cliente usando los módulos API existentes
        const [entitiesRes, commitmentsRes, usersRes] = await Promise.all([
            API?.Entities?.getAll ? API.Entities.getAll() : Promise.resolve({ success: false, data: [] }),
            API?.Commitments?.getAll ? API.Commitments.getAll() : Promise.resolve({ success: false, data: [] }),
            API?.Users?.getAll ? API.Users.getAll() : Promise.resolve({ success: false, data: [] })
        ]);

        const entities = (entitiesRes?.success && Array.isArray(entitiesRes.data)) ? entitiesRes.data : [];
        const commitments = (commitmentsRes?.success && Array.isArray(commitmentsRes.data)) ? commitmentsRes.data : [];
        const users = (usersRes?.success && Array.isArray(usersRes.data)) ? usersRes.data : [];

        const formattedResults = {
            entities: entities
                .filter(e =>
                    (e.name || '').toLowerCase().includes(term) ||
                    (e.entity_id || '').toLowerCase().includes(term)
                )
                .map(entity => ({
                    id: entity.id,
                    title: entity.name,
                    type: 'Entidad',
                    meta: `${entity.entity_id || ''} ${entity.status || ''}`.trim(),
                    link: 'entidades.html'
                })),
            commitments: commitments
                .filter(c =>
                    (c.name || c.title || '').toLowerCase().includes(term) ||
                    (c.description || '').toLowerCase().includes(term)
                )
                .map(commitment => ({
                    id: commitment.id,
                    title: commitment.name || commitment.title,
                    type: 'Compromiso',
                    meta: commitment.status || '',
                    link: 'compromisos.html'
                })),
            users: users
                .filter(u =>
                    (u.full_name || u.name || '').toLowerCase().includes(term) ||
                    (u.username || '').toLowerCase().includes(term) ||
                    (u.email || '').toLowerCase().includes(term)
                )
                .map(user => ({
                    id: user.id,
                    title: user.full_name || user.name || user.username || user.email,
                    type: 'Usuario',
                    meta: user.role || '',
                    link: 'usuarios.html'
                }))
        };

        displaySearchResults(formattedResults);

    } catch (error) {
        console.error('Error performing search:', error);
        showError('Error al realizar la búsqueda: ' + error.message);
    } finally {
        showLoading(false);
        // Restore button state
        searchBtn.innerHTML = originalIcon;
        searchBtn.disabled = false;
    }
}

// Display search results in modal
function displaySearchResults(results) {
    const modal = document.getElementById('searchResultsModal');
    const content = document.getElementById('searchResultsContent');

    let html = '';

    // Entities results
    if (results.entities.length > 0) {
        html += `
            <div class="search-section">
                <h5><i class="bi bi-building"></i> Entidades (${results.entities.length})</h5>
                ${results.entities.map(entity => `
                    <div class="search-result-item" onclick="window.location.href='${entity.link}'">
                        <div class="result-icon">
                            <i class="bi bi-building"></i>
                        </div>
                        <div class="result-content">
                            <div class="result-title">${entity.title}</div>
                            <div class="result-meta">${entity.meta}</div>
                        </div>
                    </div>
                `).join('')}
            </div>
        `;
    }

    // Commitments results
    if (results.commitments.length > 0) {
        html += `
            <div class="search-section">
                <h5><i class="bi bi-clipboard-check"></i> Compromisos (${results.commitments.length})</h5>
                ${results.commitments.map(commitment => `
                    <div class="search-result-item" onclick="window.location.href='${commitment.link}'">
                        <div class="result-icon">
                            <i class="bi bi-clipboard-check"></i>
                        </div>
                        <div class="result-content">
                            <div class="result-title">${commitment.title}</div>
                            <div class="result-meta">${commitment.meta}</div>
                        </div>
                    </div>
                `).join('')}
            </div>
        `;
    }

    // Users results
    if (results.users.length > 0) {
        html += `
            <div class="search-section">
                <h5><i class="bi bi-person"></i> Usuarios (${results.users.length})</h5>
                ${results.users.map(user => `
                    <div class="search-result-item" onclick="window.location.href='${user.link}'">
                        <div class="result-icon">
                            <i class="bi bi-person"></i>
                        </div>
                        <div class="result-content">
                            <div class="result-title">${user.title}</div>
                            <div class="result-meta">${user.meta}</div>
                        </div>
                    </div>
                `).join('')}
            </div>
        `;
    }

    if (!html) {
        html = '<p style="text-align: center; color: #666; padding: 2rem;">No se encontraron resultados para tu búsqueda.</p>';
    }

    content.innerHTML = html;
    modal.classList.add('show');
}

// Close search modal
function closeSearchModal() {
    document.getElementById('searchResultsModal').classList.remove('show');
}

// Toggle IA chat container
function toggleIAChat() {
    const container = document.getElementById('iaChatContainer');
    container.classList.toggle('show');
}

// Toggle notifications dropdown
function toggleNotifications() {
    const dropdown = document.getElementById('notificationDropdown');
    dropdown.classList.toggle('show');
}

// Update notification badge with real notifications
async function updateNotificationBadge() {
    const badge = document.getElementById('notificationBadge');
    const notificationList = document.getElementById('notificationList');

    try {
        // Generate real notifications based on deadlines and activities
        const notifications = await generateRealNotifications();

        // Filter out read notifications for badge count
        const unreadNotifications = notifications.filter(n => !n.read);

        // Update badge count
        if (unreadNotifications.length > 0) {
            badge.textContent = unreadNotifications.length;
            badge.style.display = 'flex';
        } else {
            badge.style.display = 'none';
        }

        // Update notification dropdown content
        notificationList.innerHTML = notifications.map(notification => `
            <div class="notification-item ${notification.read ? 'read' : ''}" onclick="handleNotificationClick('${notification.id}')">
                <div class="notification-icon">
                    <i class="bi ${notification.icon}"></i>
                </div>
                <div class="notification-content">
                    <div class="notification-text">${notification.title || notification.text || 'Notificación'}</div>
                    <div class="notification-time">${notification.time}</div>
                </div>
                <button class="mark-read-btn" onclick="markNotificationAsRead('${notification.id}', event)" title="Marcar como leído">
                    <i class="bi bi-check"></i>
                </button>
            </div>
        `).join('');

    } catch (error) {
        console.error('Error updating notification badge:', error);
        // Fallback: hide badge and show error in dropdown
        badge.style.display = 'none';
        notificationList.innerHTML = `
            <div class="notification-item">
                <div class="notification-icon">
                    <i class="bi bi-exclamation-triangle"></i>
                </div>
                <div class="notification-content">
                    <div class="notification-text">Error al cargar notificaciones</div>
                    <div class="notification-time">Intente recargar</div>
                </div>
            </div>
        `;
    }
}

// Generate real notifications based on system data from API
async function generateRealNotifications() {
    const notifications = [];
    const now = new Date();
    const userId = getCurrentUserId();

    if (!userId) {
        console.warn('⚠️ No user ID available for notifications');
        return [];
    }

    let existingNotifications = [];

    try {
        // First, get existing notifications from database
        const apiBaseUrl = (typeof window !== 'undefined' && (window.API_BASE_URL || window.APP_CONFIG?.API_BASE_URL))
            ? (window.API_BASE_URL || window.APP_CONFIG.API_BASE_URL)
            : (typeof window !== 'undefined' ? window.location.origin : '');

        const existingNotificationsResponse = await window.authenticatedFetch(`${apiBaseUrl}/api/notifications?user_id=${userId}`);

        if (existingNotificationsResponse.ok) {
            const result = await existingNotificationsResponse.json();
            existingNotifications = result.success ? result.data : [];
        }

        // Get commitments from API for deadlines
        const commitmentsResponse = API?.Commitments?.getAll
            ? await API.Commitments.getAll()
            : { success: false, data: [] };
        if (!commitmentsResponse) {
            console.warn('⚠️ API.Commitments no disponible en generateRealNotifications, usando fallback []');
        }

        if (commitmentsResponse?.success) {
            const commitmentsData = commitmentsResponse.success && commitmentsResponse.data && Array.isArray(commitmentsResponse.data) ? commitmentsResponse.data : [];

            // Check for upcoming deadlines from real commitments data
            const upcomingDeadlines = commitmentsData.filter(commitment => {
                if (!commitment.due_date) return false;
                const deadlineDate = new Date(commitment.due_date);
                const daysDiff = Math.ceil((deadlineDate - now) / (1000 * 60 * 60 * 24));
                return daysDiff <= 7 && daysDiff > 0 && commitment.status !== 'completed';
            });

            // Create notifications for upcoming deadlines
            for (const commitment of upcomingDeadlines) {
                // Skip invalid commitments
                if (!commitment?.id) {
                    continue;
                }
                const deadlineDate = new Date(commitment.due_date);
                const daysDiff = Math.ceil((deadlineDate - now) / (1000 * 60 * 60 * 24));
                const commitmentTitle = commitment.name || commitment.title || 'Sin título';
                const notificationText = `Compromiso "${commitmentTitle}" vence en ${daysDiff} día${daysDiff !== 1 ? 's' : ''}`;
                const timeText = `${daysDiff === 1 ? 'Mañana' : `En ${daysDiff} días`}`;

                // Check if notification already exists
                const existingNotification = existingNotifications.find(n =>
                    n.title === notificationText && n.type === 'deadline' &&
                    n.metadata?.commitment_id === commitment.id
                );

                if (existingNotification) {
                    notifications.push({
                        id: existingNotification.id,
                        icon: 'bi-calendar-event',
                        text: notificationText,
                        time: timeText,
                        type: 'deadline',
                        read: existingNotification.read
                    });
                } else {
                    // Create new notification in database
                    try {
                        const createResponse = await window.authenticatedFetch(`${apiBaseUrl}/api/notifications`, {
                            method: 'POST',
                            headers: {
                                'Content-Type': 'application/json',
                                'user-id': userId
                            },
                            body: JSON.stringify({
                                title: notificationText,
                                message: `Tienes un compromiso próximo a vencer: ${commitment.title}`,
                                type: 'deadline',
                                read: false,
                                metadata: {
                                    commitment_id: commitment.id,
                                    deadline: commitment.due_date,
                                    days_until: daysDiff
                                }
                            })
                        });

                        if (createResponse.ok) {
                            const result = await createResponse.json();
                            if (result.success) {
                                notifications.push({
                                    id: result.data.id,
                                    icon: 'bi-calendar-event',
                                    text: notificationText,
                                    time: timeText,
                                    type: 'deadline',
                                    read: false
                                });
                            }
                        }
                    } catch (error) {
                        console.warn('⚠️ Error creating deadline notification:', error);
                    }
                }
            }

            // Check for recently created commitments (last 24 hours)
            const recentCommitments = commitmentsData.filter(commitment => {
                if (!commitment.created_at) return false;
                const createdDate = new Date(commitment.created_at);
                const hoursDiff = Math.floor((now - createdDate) / (1000 * 60 * 60));
                return hoursDiff <= 24;
            });

            // Create notifications for recent commitments
            for (const commitment of recentCommitments) {
                // Skip invalid commitments
                if (!commitment?.id) {
                    continue;
                }
                const createdDate = new Date(commitment.created_at);
                const minutesDiff = Math.floor((now - createdDate) / (1000 * 60));
                const hoursDiff = Math.floor(minutesDiff / 60);
                const commitmentTitle = commitment.name || commitment.title || 'Sin título';
                const notificationText = `Nuevo compromiso creado: "${commitmentTitle}"`;

                let timeText;
                if (minutesDiff < 1) {
                    timeText = 'Ahora mismo';
                } else if (minutesDiff < 60) {
                    timeText = `Hace ${minutesDiff} minuto${minutesDiff !== 1 ? 's' : ''}`;
                } else {
                    timeText = `Hace ${hoursDiff} hora${hoursDiff !== 1 ? 's' : ''}`;
                }

                // Check if notification already exists
                const existingNotification = existingNotifications.find(n =>
                    n.title === notificationText && n.type === 'activity' &&
                    n.metadata?.commitment_id === commitment.id
                );

                if (existingNotification) {
                    notifications.push({
                        id: existingNotification.id,
                        icon: 'bi-clipboard-check',
                        text: notificationText,
                        time: timeText,
                        type: 'activity',
                        read: existingNotification.read
                    });
                } else {
                    // Create new notification in database
                    try {
                        const createResponse = await window.authenticatedFetch(`${apiBaseUrl}/api/notifications`, {
                            method: 'POST',
                            headers: {
                                'Content-Type': 'application/json',
                                'user-id': userId
                            },
                            body: JSON.stringify({
                                title: notificationText,
                                message: `Se ha creado un nuevo compromiso: ${commitment.title}`,
                                type: 'activity',
                                read: false,
                                metadata: {
                                    commitment_id: commitment.id,
                                    created_at: commitment.created_at,
                                    hours_ago: hoursDiff
                                }
                            })
                        });

                        if (createResponse.ok) {
                            const result = await createResponse.json();
                            if (result.success) {
                                notifications.push({
                                    id: result.data.id,
                                    icon: 'bi-clipboard-check',
                                    text: notificationText,
                                    time: timeText,
                                    type: 'activity',
                                    read: false
                                });
                            }
                        }
                    } catch (error) {
                        console.warn('⚠️ Error creating activity notification:', error);
                    }
                }
            }
        }

        // Get entities from API for recent updates with defensive access
        const entitiesResponse = API?.Entities?.getAll
            ? await API.Entities.getAll()
            : { success: false, data: [] };
        if (!entitiesResponse) {
            console.warn('⚠️ API.Entities.getAll() retornó undefined en notificaciones, usando fallback []');
        }

        if (entitiesResponse.success) {
            const entitiesData = entitiesResponse.success && entitiesResponse.data && Array.isArray(entitiesResponse.data) ? entitiesResponse.data : [];

            // Check for recently updated entities
            const recentEntities = entitiesData.filter(entity => {
                if (!entity.updated_at) return false;
                const updatedDate = new Date(entity.updated_at);
                const hoursDiff = Math.floor((now - updatedDate) / (1000 * 60 * 60));
                return hoursDiff <= 24;
            });

            // Get virtual IDs of notifications already marked as read in DB
            const readVirtualIds = existingNotifications
                .filter(n => n.metadata && n.metadata.virtual_id && n.read)
                .map(n => n.metadata.virtual_id);

            recentEntities.forEach(entity => {
                const updatedDate = new Date(entity.updated_at);
                const hoursDiff = Math.floor((now - updatedDate) / (1000 * 60 * 60));
                const notificationId = `activity-entity-${entity.id}`;

                notifications.push({
                    id: notificationId,
                    icon: 'bi-building',
                    text: `Entidad actualizada: "${entity.name}"`,
                    time: `Hace ${hoursDiff} hora${hoursDiff !== 1 ? 's' : ''}`,
                    type: 'activity',
                    read: readVirtualIds.includes(notificationId)
                });
            });
        }

    } catch (error) {
        console.error('Error generating notifications:', error);
        // Return empty array if API fails
        return [];
    }

    // Incluir notificaciones persistidas directamente en BD (ej. eventos de equipo)
    const includedIds = new Set(notifications.map(n => String(n.id)));
    existingNotifications
        .filter(n => !includedIds.has(String(n.id)) && !(n.metadata && n.metadata.virtual_id))
        .forEach(n => {
            let icon = 'bi-clipboard-check';
            if (n.metadata && n.metadata.event_id) {
                icon = 'bi-calendar-event';
            } else if (n.type === 'deadline') {
                icon = 'bi-calendar-event';
            } else if (n.type === 'warning') {
                icon = 'bi-exclamation-triangle';
            } else if (n.type === 'info') {
                icon = 'bi-info-circle';
            }

            notifications.push({
                id: n.id,
                icon: icon,
                text: n.title,
                time: formatNotificationRelativeTime(n.created_at),
                type: n.type || 'activity',
                read: n.read
            });
        });

    // Sort by urgency (deadlines first, then activities)
    return notifications.sort((a, b) => {
        if (a.type === 'deadline' && b.type !== 'deadline') return -1;
        if (a.type !== 'deadline' && b.type === 'deadline') return 1;
        return 0;
    });
}

// Handle notification click
function handleNotificationClick(notificationId) {
    const isInPagesFolder = window.location.pathname.includes('/pages/');
    const prefix = isInPagesFolder ? '' : 'pages/';

    if (notificationId.startsWith('deadline-')) {
        // Navigate to calendar or deadlines section
        window.location.href = `${prefix}calendario.html`;
    } else {
        // Navigate to activities section
        window.location.href = `${prefix}registros.html`;
    }
}

// Mark notification as read
async function markNotificationAsRead(notificationId, event) {
    event.stopPropagation(); // Prevent triggering the notification click

    console.log(`🔍 markNotificationAsRead - notificationId: ${notificationId}`);

    // Update UI immediately for better UX
    const notificationList = document.getElementById('notificationList');
    const notifications = notificationList.querySelectorAll('.notification-item');

    notifications.forEach(notification => {
        // Find the mark-read button inside this notification and check if it matches the ID
        const markReadBtn = notification.querySelector('.mark-read-btn');
        if (markReadBtn && markReadBtn.getAttribute('onclick').includes(notificationId)) {
            notification.classList.add('read');
            markReadBtn.style.display = 'none';
        }
    });

    // Sync with database
    const synced = await syncNotificationAsRead(notificationId);

    // Refresh badge after sync to reflect DB state
    if (synced) {
        console.log('✅ Sync successful, updating notification badge and list');
        updateNotificationBadge();
    } else {
        console.warn('⚠️ Sync failed, but UI was already updated');
    }
}

// Sync notification as read with database
async function syncNotificationAsRead(notificationId) {
    try {
        const userId = getCurrentUserId();
        console.log(`🔍 syncNotificationAsRead - userId: ${userId}, notificationId: ${notificationId}`);

        if (!userId) {
            console.warn('⚠️ No user ID available for sync');
            return;
        }

        const apiBaseUrl = (typeof window !== 'undefined' && (window.API_BASE_URL || window.APP_CONFIG?.API_BASE_URL))
            ? (window.API_BASE_URL || window.APP_CONFIG.API_BASE_URL)
            : (typeof window !== 'undefined' ? window.location.origin : '');

        console.log(`📡 Enviando PUT a ${apiBaseUrl}/api/notifications/${notificationId}/read con user-id: ${userId}`);

        const response = await window.authenticatedFetch(`${apiBaseUrl}/api/notifications/${notificationId}/read`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                'user-id': userId
            }
        });

        console.log(`📡 Respuesta del servidor: ${response.status} ${response.statusText}`);

        if (response.ok) {
            const result = await response.json();
            console.log('✅ Notificación marcada como leída en servidor:', result);
            return true;
        } else {
            const errorText = await response.text();
            console.warn(`⚠️ Error sincronizando notificación con servidor (${response.status}):`, errorText);
            return false;
        }
    } catch (error) {
        console.warn('⚠️ Error de red sincronizando notificación, pero se marcó localmente:', error);
        return false;
    }
}

// Load recent activities from API
async function loadRecentActivities() {
    const activitiesList = document.getElementById('recentActivitiesList');
    if (!activitiesList) return;
    const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    try {
        const me = window.currentUser || {};
        const isCliente = me.role === 'cliente';
        let records = [];

        // 1) Backend /api/records: ordenado y, para cliente, filtrado en servidor
        try {
            const apiBase = (window.API_BASE_URL || window.APP_CONFIG?.API_BASE_URL || window.location.origin || '').replace(/\/$/, '');
            const params = new URLSearchParams({ limit: '10', offset: '0' });
            if (isCliente) params.set('username', me.username || me.name || me.email || '');
            const resp = await window.authenticatedFetch(`${apiBase}/api/records?${params}`);
            if (resp.ok) {
                const result = await resp.json();
                const payload = result?.data;
                records = Array.isArray(payload) ? payload : (Array.isArray(payload?.data) ? payload.data : []);
            }
        } catch (e) {
            console.warn('⚠️ /api/records no disponible, usando fallback:', e.message);
        }

        // 2) Fallback: tabla records vía Supabase
        if (!records.length && API?.Records?.getAll) {
            const r = await API.Records.getAll();
            records = r?.success && Array.isArray(r.data) ? r.data : [];
        }

        // Cliente: solo sus propias acciones (defensa adicional en el front)
        if (isCliente) {
            const mine = [me.username, me.name, me.full_name, me.email]
                .filter(Boolean).map(v => String(v).toLowerCase());
            records = records.filter(rec => rec.username && mine.includes(String(rec.username).toLowerCase()));
        }

        records = records
            .sort((a, b) => new Date(b.timestamp || b.created_at || 0) - new Date(a.timestamp || a.created_at || 0))
            .slice(0, 10);

        // Transform records to activities format
        const activities = records.map(record => {
            let icon = 'bi-activity';
            let text = esc(record.action);

            switch (record.action) {
                case 'login':
                    icon = 'bi-box-arrow-in-right';
                    text = `Usuario ${esc(record.username)} inició sesión`;
                    break;
                case 'logout':
                    icon = 'bi-box-arrow-right';
                    text = `Usuario ${esc(record.username)} cerró sesión`;
                    break;
                case 'create_commitment':
                    icon = 'bi-clipboard-check';
                    text = `Nuevo compromiso creado`;
                    break;
                case 'update_commitment':
                    icon = 'bi-clipboard-check';
                    text = `Compromiso actualizado`;
                    break;
                case 'create_entity':
                    icon = 'bi-building';
                    text = `Nueva entidad registrada`;
                    break;
                case 'update_entity':
                    icon = 'bi-building';
                    text = `Entidad actualizada`;
                    break;
                case 'create_user':
                    icon = 'bi-person-plus';
                    text = `Nuevo usuario registrado`;
                    break;
                case 'update_user':
                    icon = 'bi-person';
                    text = `Usuario actualizado`;
                    break;
                default:
                    icon = 'bi-activity';
                    text = esc(record.action);
            }

            // Calculate relative time
            const recordDate = new Date(record.timestamp || record.created_at);
            const now = new Date();
            const diffMs = now - recordDate;
            const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
            const diffDays = Math.floor(diffHours / 24);

            let meta;
            if (diffHours < 1) {
                meta = 'Hace menos de 1 hora';
            } else if (diffHours < 24) {
                meta = `Hace ${diffHours} hora${diffHours !== 1 ? 's' : ''}`;
            } else {
                meta = `Hace ${diffDays} día${diffDays !== 1 ? 's' : ''}`;
            }

            return { icon, text, meta };
        });

        // If no activities, show a message
        if (activities.length === 0) {
            activitiesList.innerHTML = `
                <div class="text-center py-4 text-muted">
                    <i class="bi bi-info-circle fs-4"></i>
                    <p class="mt-2">No hay actividades recientes</p>
                </div>
            `;
            return;
        }

        activitiesList.innerHTML = activities.map(activity => `
            <div class="activity-item">
                <div class="activity-icon">
                    <i class="bi ${activity.icon}"></i>
                </div>
                <div class="activity-content">
                    <div class="activity-text">${activity.text}</div>
                    <div class="activity-meta">${activity.meta}</div>
                </div>
            </div>
        `).join('');

    } catch (error) {
        console.error('Error loading recent activities:', error);
        activitiesList.innerHTML = `
            <div class="text-center py-4 text-muted">
                <i class="bi bi-info-circle fs-4"></i>
                <p class="mt-2">No hay actividades recientes</p>
            </div>
        `;
    }
}

// Load upcoming deadlines from API - DESACTIVADA (elemento HTML eliminado)
/*
async function loadUpcomingDeadlines() {
    const deadlinesList = document.getElementById('upcomingDeadlinesList');

    try {
        // Get commitments from API (with defensive check)
        const commitmentsResponse = API?.Commitments?.getAll
            ? await API.Commitments.getAll()
            : { success: false, data: [] };
        if (!commitmentsResponse) {
            console.warn('⚠️ API.Commitments no disponible en loadUpcomingDeadlines, usando fallback []');
        }

        if (!commitmentsResponse?.success) {
            console.warn('⚠️ Error al cargar compromisos, usando datos vacíos');
        }

        const commitments = commitmentsResponse?.success && commitmentsResponse?.data && Array.isArray(commitmentsResponse.data) ? commitmentsResponse.data : [];

        // Filter upcoming deadlines (next 30 days, not completed)
        const now = new Date();
        const thirtyDaysFromNow = new Date();
        thirtyDaysFromNow.setDate(now.getDate() + 30);

        const upcomingDeadlines = commitments
            .filter(commitment => {
                if (!commitment.due_date || commitment.status === 'completed') return false;
                const deadlineDate = new Date(commitment.due_date);
                return deadlineDate >= now && deadlineDate <= thirtyDaysFromNow;
            })
            .sort((a, b) => new Date(a.due_date) - new Date(b.due_date))
            .slice(0, 5); // Limit to 5 items

        // Transform to display format
        const deadlines = upcomingDeadlines.map(commitment => {
            const deadlineDate = new Date(commitment.due_date);
            const daysDiff = Math.ceil((deadlineDate - now) / (1000 * 60 * 60 * 24));

            // Format date in Spanish
            const months = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun',
                'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
            const formattedDate = `${deadlineDate.getDate()} ${months[deadlineDate.getMonth()]} ${deadlineDate.getFullYear()}`;

            // Determine urgency
            let status = 'normal';
            if (daysDiff <= 3) {
                status = 'urgent';
            } else if (daysDiff <= 7) {
                status = 'warning';
            }

            return {
                title: commitment.title,
                date: formattedDate,
                status: status,
                daysLeft: daysDiff
            };
        });

        // If no deadlines, show a message
        if (deadlines.length === 0) {
            deadlinesList.innerHTML = `
                <div class="text-center py-4 text-muted">
                    <i class="bi bi-calendar-check fs-4"></i>
                    <p class="mt-2">No hay fechas límite próximas</p>
                </div>
            `;
            return;
        }

        deadlinesList.innerHTML = deadlines.map(deadline => `
            <div class="deadline-item">
                <div class="deadline-icon">
                    <i class="bi bi-calendar-event"></i>
                </div>
                <div class="deadline-content">
                    <div class="deadline-title">${deadline.title}</div>
                    <div class="deadline-date">${deadline.date}</div>
                </div>
                ${deadline.status === 'urgent' ? '<div class="deadline-status urgent">URGENTE</div>' :
                deadline.status === 'warning' ? '<div class="deadline-status warning">PRÓXIMO</div>' : ''}
            </div>
        `).join('');

    } catch (error) {
        console.error('Error loading upcoming deadlines:', error);
        // Show empty state
        deadlinesList.innerHTML = `
            <div class="text-center py-4 text-muted">
                <i class="bi bi-info-circle fs-4"></i>
                <p class="mt-2">No hay fechas límite próximas</p>
            </div>
        `;
    }
}
*/

// Load calendar events from API
async function loadCalendarEvents() {
    const eventsList = document.getElementById('calendarEvents');

    try {
        // Get commitments from API for calendar events (with defensive check)
        const commitmentsResponse = API?.Commitments?.getAll
            ? await API.Commitments.getAll()
            : { success: false, data: [] };
        if (!commitmentsResponse) {
            console.warn('⚠️ API.Commitments no disponible en loadCalendarEvents, usando fallback []');
        }

        if (!commitmentsResponse?.success) {
            console.warn('⚠️ Error al cargar eventos del calendario, usando datos vacíos');
        }

        const commitments = commitmentsResponse?.success && commitmentsResponse?.data && Array.isArray(commitmentsResponse.data) ? commitmentsResponse.data : [];

        // Get current month and year from display
        const currentMonthEl = document.getElementById('currentMonth');
        const currentText = currentMonthEl.textContent;
        const [monthName, year] = currentText.split(' ');
        const months = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
            'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
        const monthIndex = months.indexOf(monthName);

        // Filter commitments for current month and year
        const currentMonthEvents = commitments.filter(commitment => {
            if (!commitment.due_date) return false;
            const deadlineDate = new Date(commitment.due_date);
            return deadlineDate.getMonth() === monthIndex && deadlineDate.getFullYear() === parseInt(year);
        });

        // Transform to display format
        const events = currentMonthEvents.slice(0, 5).map(commitment => {
            const deadlineDate = new Date(commitment.due_date);
            const day = deadlineDate.getDate();

            // Format time (assuming deadline is the event time)
            const time = deadlineDate.toLocaleTimeString('es-ES', {
                hour: '2-digit',
                minute: '2-digit',
                hour12: true
            });

            return {
                date: day,
                title: commitment.title,
                time: time
            };
        });

        // If no events, show a message
        if (events.length === 0) {
            eventsList.innerHTML = `
                <div class="text-center py-4 text-muted">
                    <i class="bi bi-calendar-x fs-4"></i>
                    <p class="mt-2">No hay eventos este mes</p>
                </div>
            `;
            return;
        }

        eventsList.innerHTML = events.map(event => `
            <div class="calendar-event">
                <div class="event-date">${event.date}</div>
                <div class="event-content">
                    <div class="event-title">${event.title}</div>
                    <div class="event-time">${event.time}</div>
                </div>
            </div>
        `).join('');

    } catch (error) {
        console.error('Error loading calendar events:', error);
        // Show empty state
        eventsList.innerHTML = `
            <div class="text-center py-4 text-muted">
                <i class="bi bi-info-circle fs-4"></i>
                <p class="mt-2">No hay eventos este mes</p>
            </div>
        `;
    }
}

// Load AI insights
async function loadAIInsights() {
    const insightsElement = document.getElementById('aiInsightsContent');
    const loadingElement = document.getElementById('aiInsightsLoading');

    // Show loading spinner
    loadingElement.style.display = 'inline-block';
    insightsElement.style.display = 'none';

    try {
        // Generate insights based on real database data
        const insights = await generateDatabaseInsights();

        // Hide loading spinner and show content
        loadingElement.style.display = 'none';
        insightsElement.style.display = 'block';
        insightsElement.textContent = insights;
    } catch (error) {
        console.error('Error loading insights:', error);
        // Hide loading spinner and show empty content
        loadingElement.style.display = 'none';
        insightsElement.style.display = 'block';
        insightsElement.textContent = '';
    }
}

// Generate insights based on real database data
async function generateDatabaseInsights() {
    try {
        // Fetch real data from database with defensive API access
        const entitiesCall = API?.Entities?.getAll ? API.Entities.getAll() : Promise.resolve({ success: false, data: [] });
        const commitmentsCall = API?.Commitments?.getAll ? API.Commitments.getAll() : Promise.resolve({ success: false, data: [] });
        const usersCall = API?.Users?.getAll ? API.Users.getAll() : Promise.resolve({ success: false, data: [] });
        const recordsCall = API?.Records?.getAll ? API.Records.getAll({ limit: 50, offset: 0 }) : Promise.resolve({ success: false, data: [] });

        const [entitiesResponse, commitmentsResponse, usersResponse, recordsResponse] = await Promise.all([
            entitiesCall,
            commitmentsCall,
            usersCall,
            recordsCall
        ]);

        if (!entitiesResponse) {
            console.warn('⚠️ API.Entities.getAll() returned undefined, usando fallback []');
        }
        if (!commitmentsResponse) {
            console.warn('⚠️ API.Commitments.getAll() returned undefined, usando fallback []');
        }
        if (!usersResponse) {
            console.warn('⚠️ API.Users.getAll() returned undefined, usando fallback []');
        }
        if (!recordsResponse) {
            console.warn('⚠️ API.Records.getAll() returned undefined, usando fallback []');
        }

        const entities = entitiesResponse.success && entitiesResponse.data && Array.isArray(entitiesResponse.data) ? entitiesResponse.data : [];
        const commitments = commitmentsResponse.success && commitmentsResponse.data && Array.isArray(commitmentsResponse.data) ? commitmentsResponse.data : [];
        const users = usersResponse.success && usersResponse.data && Array.isArray(usersResponse.data) ? usersResponse.data : [];
        const records = recordsResponse.success && recordsResponse.data && Array.isArray(recordsResponse.data) ? recordsResponse.data : [];

        // Calculate metrics
        const totalEntities = entities.length;
        const totalCommitments = commitments.length;
        const activeCommitments = commitments.filter(c => c.status !== 'completed').length;
        const completedCommitments = commitments.filter(c => c.status === 'completed').length;
        const totalUsers = users.length;
        const activeUsers = users.filter(u => u.active !== false).length;

        // Calculate recent activity (last 7 days)
        const sevenDaysAgo = new Date();
        sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
        const recentRecords = records.filter(r => new Date(r.timestamp) > sevenDaysAgo);
        const recentActivity = recentRecords.length;

        // Calculate upcoming deadlines (next 7 days)
        const now = new Date();
        const nextWeek = new Date();
        nextWeek.setDate(now.getDate() + 7);
        const upcomingDeadlines = commitments.filter(c => {
            if (!c.due_date || c.status === 'completed') return false;
            const deadline = new Date(c.due_date);
            return deadline >= now && deadline <= nextWeek;
        }).length;

        // Generate insights based on data
        let insights = '';

        if (totalEntities === 0 && totalCommitments === 0) {
            insights = 'Sistema inicializado. No hay entidades ni compromisos registrados aún.';
        } else {
            const completionRate = totalCommitments > 0 ? Math.round((completedCommitments / totalCommitments) * 100) : 0;

            insights = `Analizando entidades trabajadas`;

            if (completionRate > 0) {
                insights += `Tasa de cumplimiento: ${completionRate}%. `;
            }

            if (recentActivity > 0) {
                insights += `Actividad reciente: ${recentActivity} acciones en los últimos 7 días. `;
            }

            if (upcomingDeadlines > 0) {
                insights += `${upcomingDeadlines} compromisos con fecha límite próxima.`;
            }
        }

        return insights;

    } catch (error) {
        console.error('Error generating database insights:', error);
        return 'No se pudieron cargar las estadísticas del sistema.';
    }
}

// Handle AI widget click
function handleAIWidgetClick() {
    navigateTo('Soporte IA');
}

// Export data functionality
async function exportData(type) {
    try {
        let data = [];
        let filename = '';

        if (type === 'commitments') {
            // Export real commitments data from API with defensive access
            const commitmentsResponse = API?.Commitments?.getAll
                ? await API.Commitments.getAll()
                : { success: false, data: [] };
            if (!commitmentsResponse) {
                console.warn('⚠️ API.Commitments.getAll() retornó undefined en exportData, usando fallback []');
                commitmentsResponse = { success: false, data: [] };
            }
            if (commitmentsResponse.success && commitmentsResponse.data && Array.isArray(commitmentsResponse.data)) {
                // Resolver nombres de entidades para mostrar nombre en vez de UUID
                const entitiesResponse = API?.Entities?.getAll
                    ? await API.Entities.getAll()
                    : { success: false, data: [] };
                const entityNames = {};
                if (entitiesResponse?.success && Array.isArray(entitiesResponse.data)) {
                    entitiesResponse.data.forEach(e => { entityNames[e.id] = e.name; });
                }

                data = commitmentsResponse.data.map(commitment => ({
                    id: commitment.id,
                    nombre: commitment.name || commitment.title || '',
                    descripcion: commitment.description || '',
                    estado: commitment.status || '',
                    fecha_inicio: commitment.start_date || '',
                    fecha_fin: commitment.end_date || '',
                    entidad: entityNames[commitment.entity_id] || commitment.entity_id || '',
                    preparador: commitment.preparer || '',
                    revisor: commitment.reviewer || '',
                    fecha_creacion: commitment.created_at || ''
                }));
            }
            filename = 'compromisos_cfe_insight.csv';
        } else if (type === 'entities') {
            // Export entities data from API with defensive access
            const entitiesResponse = API?.Entities?.getAll
                ? await API.Entities.getAll()
                : { success: false, data: [] };
            if (!entitiesResponse) {
                console.warn('⚠️ API.Entities.getAll() retornó undefined en exportData, usando fallback []');
                entitiesResponse = { success: false, data: [] };
            }
            if (entitiesResponse.success && entitiesResponse.data && Array.isArray(entitiesResponse.data)) {
                data = entitiesResponse.data.map(entity => ({
                    id: entity.id,
                    nombre: entity.name || '',
                    entidad_id: entity.entity_id || '',
                    razon_social: entity.business_name || '',
                    descripcion: entity.description || '',
                    pais: entity.country || '',
                    direccion: entity.address || '',
                    email: entity.email || '',
                    telefono: entity.phone || '',
                    nit: entity.nit || '',
                    estado: entity.status || '',
                    encargado: entity.encargado || entity.responsible || '',
                    fecha_registro: entity.created_at || ''
                }));
            }
            filename = 'entidades_cfe_insight.csv';
        }

        if (data.length === 0) {
            alert('No hay datos para exportar.');
            return;
        }

        // Usar solo columnas que tengan al menos un valor en alguna fila
        const allHeaders = Object.keys(data[0]);
        const headers = allHeaders.filter(header =>
            data.some(row => row[header] !== '' && row[header] !== null && row[header] !== undefined)
        );

        // Convert to CSV (escapando comillas internas)
        const escapeCell = value => `"${String(value ?? '').replace(/"/g, '""')}"`;
        const csvContent = [
            headers.map(escapeCell).join(','),
            ...data.map(row => headers.map(header => escapeCell(row[header])).join(','))
        ].join('\n');

        // Download file (BOM para que Excel respete acentos/UTF-8)
        const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
        const link = document.createElement('a');
        const url = URL.createObjectURL(blob);
        link.setAttribute('href', url);
        link.setAttribute('download', filename);
        link.style.visibility = 'hidden';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);

        alert(`Datos exportados exitosamente como ${filename}`);

    } catch (error) {
        console.error('Error exporting data:', error);
        alert('Error al exportar los datos.');
    }
}

// Send IA chat message
async function sendIAChatMessage() {
    const input = document.getElementById('iaChatInput');
    const message = input.value.trim();
    if (!message) return;

    const messagesContainer = document.getElementById('iaChatMessages');

    // Add user message
    const userMessage = document.createElement('div');
    userMessage.className = 'chat-message user';
    userMessage.textContent = message;
    messagesContainer.appendChild(userMessage);

    // Clear input
    input.value = '';

    // Add typing indicator
    const typingMessage = document.createElement('div');
    typingMessage.className = 'chat-message ai typing';
    typingMessage.textContent = 'Escribiendo...';
    messagesContainer.appendChild(typingMessage);

    // Scroll to bottom
    messagesContainer.scrollTop = messagesContainer.scrollHeight;

    try {
        // Get AI response - usar role del usuario actual
        const userRole = window.currentUser?.role || 'user';
        const response = await intelligentChatResponse(message, [], userRole);

        // Remove typing indicator
        messagesContainer.removeChild(typingMessage);

        // Add AI response
        const aiMessage = document.createElement('div');
        aiMessage.className = 'chat-message ai';
        aiMessage.textContent = response;
        messagesContainer.appendChild(aiMessage);

    } catch (error) {
        console.error('Error getting AI response:', error);
        messagesContainer.removeChild(typingMessage);

        const errorMessage = document.createElement('div');
        errorMessage.className = 'chat-message ai';
        errorMessage.textContent = 'Lo siento, hubo un error al procesar tu mensaje. Por favor, intenta de nuevo.';
        messagesContainer.appendChild(errorMessage);
    }

    // Scroll to bottom
    messagesContainer.scrollTop = messagesContainer.scrollHeight;
}

// Handle chat key press
function handleChatKeyPress(event) {
    if (event.key === 'Enter') {
        sendIAChatMessage();
    }
}

// Calendar navigation functions
function previousMonth() {
    const currentMonthEl = document.getElementById('currentMonth');
    const months = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
        'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
    let currentText = currentMonthEl.textContent;
    let [month, year] = currentText.split(' ');
    let monthIndex = months.indexOf(month);
    if (monthIndex === 0) {
        monthIndex = 11;
        year = parseInt(year) - 1;
    } else {
        monthIndex--;
    }
    currentMonthEl.textContent = `${months[monthIndex]} ${year}`;
    loadCalendarEvents(); // Reload events for new month
}

function nextMonth() {
    const currentMonthEl = document.getElementById('currentMonth');
    const months = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
        'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
    let currentText = currentMonthEl.textContent;
    let [month, year] = currentText.split(' ');
    let monthIndex = months.indexOf(month);
    if (monthIndex === 11) {
        monthIndex = 0;
        year = parseInt(year) + 1;
    } else {
        monthIndex++;
    }
    currentMonthEl.textContent = `${months[monthIndex]} ${year}`;
    loadCalendarEvents(); // Reload events for new month
}

// ==========================================
// INICIALIZACIÓN DE DASHBOARD
// ==========================================

/**
 * Inicializar dashboard DESPUÉS de que protectPage() cargue window.currentUser
 * Esta función se ejecuta desde el callback de protectPage() en dashboard.html
 */
async function initializeDashboardPage() {
    try {
        console.log('📊 dashboard.js: initializeDashboardPage()');

        // 🎯 ESPERAR A QUE EL USUARIO ESTÉ COMPLETAMENTE CARGADO
        console.log('⏳ dashboard.js: Esperando window.currentUserReady...');
        await window.currentUserReady;
        console.log('✅ dashboard.js: window.currentUserReady resuelto');

        // Verificar que currentUser esté disponible
        if (!window.currentUser) {
            console.error('❌ dashboard.js: window.currentUser es null después de esperar');
            showError('Error: Usuario no cargado. Por favor, recarga la página.');
            return;
        }

        // Setear nombre de usuario
        const userName = window.currentUser.name || window.currentUser.full_name || window.currentUser.username || 'Usuario';
        const welcomeElement = document.getElementById('welcomeText');
        if (welcomeElement) {
            welcomeElement.textContent = `Hola, ${userName}`;
            console.log(`✅ dashboard.js: Usuario ${userName} cargado`);
        }

        // Aplicar restricciones de visibilidad para roles específicos
        applyDashboardRoleVisibility();

        // Inicializar dashboard
        console.log('🎬 dashboard.js: Inicializando dashboard...');
        initializeDashboard();

    } catch (error) {
        console.error('❌ dashboard.js: Error en initializeDashboardPage:', error);
        showError('Error al cargar el dashboard: ' + error.message);
    }
}

// ==========================================
// COMPATIBILIDAD: Mantener DOMContentLoaded por si hay código que lo use
// ==========================================

// Nota: La inicialización REAL se hace en dashboard.html via protectPage(initializeDashboardPage)
// DOMContentLoaded aquí es solo para verificar que el DOM esté listo
document.addEventListener('DOMContentLoaded', function () {
    console.log('📊 dashboard.js: DOMContentLoaded (esperando protectPage callback)...');
});

// Aplicar restricciones de UI en dashboard por rol
function applyDashboardRoleVisibility() {
    const role = window.currentUser?.role;
    if (!role) {
        console.warn('⚠️ applyDashboardRoleVisibility: No hay rol definido');
        return;
    }

    console.log(`🔍 Aplicando visibilidad para rol: ${role}`);

    // Selectores generales para botones de acciones rápidas
    const allRoleRestrictedSelectors = [
        'a.action-btn[href="usuarios.html"]',
        'a.action-btn[href="grupos.html"]',
        'a.action-btn[href="entidades.html"]',
        'a.action-btn[href="formularios.html"]',
        'button.action-btn[onclick*="Entidades"]',
        '#iaChatBtn'
    ];

    // Para auditor básico: permitir ENTIDADES, pero ocultar USUARIOS, GRUPOS e IA
    if (role === 'auditor') {
        console.log('🚫 Ocultando botones restringidos para rol auditor');

        const auditorHideSelectors = [
            'a.action-btn[href="usuarios.html"]',
            'a.action-btn[href="grupos.html"]',
            '#iaChatBtn'
        ];

        auditorHideSelectors.forEach(selector => {
            const el = document.querySelector(selector);
            if (el) {
                el.style.display = 'none';
                console.log(`✅ Botón oculto (auditor): ${selector}`);
            } else {
                console.warn(`⚠️ No se encontró botón (auditor): ${selector}`);
            }
        });

        // Asegurar que Entidades siga visible para auditor
        const auditorShowSelectors = [
            'a.action-btn[href="entidades.html"]',
            'button.action-btn[onclick*="Entidades"]'
        ];
        auditorShowSelectors.forEach(selector => {
            const el = document.querySelector(selector);
            if (el) {
                el.style.display = '';
                console.log(`✅ Botón mostrado (auditor): ${selector}`);
            }
        });
    } else if (role === 'cliente') {
        console.log('🚫 Ocultando botones restringidos para rol cliente');
        // Cliente: solo se ocultan Usuarios e IA. Entidades y Grupos quedan visibles.
        const clienteHideSelectors = [
            'a.action-btn[href="usuarios.html"]',
            'a.action-btn[href="formularios.html"]',
            '#iaChatBtn'
        ];
        clienteHideSelectors.forEach(selector => {
            const el = document.querySelector(selector);
            if (el) el.style.display = 'none';
        });
        [
            'a.action-btn[href="grupos.html"]',
            'a.action-btn[href="entidades.html"]',
            'button.action-btn[onclick*="Entidades"]'
        ].forEach(selector => {
            const el = document.querySelector(selector);
            if (el) el.style.display = '';
        });
        // Respaldo por JS: si el CSS no alcanzó a aplicarse, ocultar todo lo interno
        document.querySelectorAll('.role-internal-only').forEach(el => {
            el.style.display = 'none';
        });
    } else if (role === 'auditor_senior') {
        console.log(`✅ Auditor Senior - Mostrando Entidades, Grupos y Usuarios`);
        // Para Auditor Senior: mostrar Entidades, Grupos y Usuarios
        const seniorSelectorsToHide = [
            '#iaChatBtn'
        ];
        const seniorSelectorsToShow = [
            'a.action-btn[href="grupos.html"]',
            'a.action-btn[href="entidades.html"]',
            'a.action-btn[href="usuarios.html"]',
            'button.action-btn[onclick*="Entidades"]'
        ];

        // Ocultar solo IA Chat
        seniorSelectorsToHide.forEach(selector => {
            const el = document.querySelector(selector);
            if (el) {
                el.style.display = 'none';
                console.log(`✅ Botón oculto para Auditor Senior: ${selector}`);
            }
        });

        // Mostrar Entidades, Grupos y Usuarios
        seniorSelectorsToShow.forEach(selector => {
            const el = document.querySelector(selector);
            if (el) {
                el.style.display = '';
                console.log(`✅ Botón mostrado para Auditor Senior: ${selector}`);
            }
        });
    } else {
        console.log(`✅ Mostrando todos los botones para rol: ${role}`);
        // Asegurarse de que los botones sean visibles para otros roles
        allRoleRestrictedSelectors.forEach(selector => {
            const el = document.querySelector(selector);
            if (el) {
                el.style.display = '';
            }
        });
    }
}

// Calendar functionality for dashboard
let calendarCurrentDate = new Date();
let selectedDate = null;
let calendarEvents = [];

// Show events in calendar events section
function showCalendarEvents() {
    const calendarEventsContainer = document.getElementById('calendarEvents');
    if (!calendarEventsContainer) return;

    // Get current month events
    const year = calendarCurrentDate.getFullYear();
    const month = calendarCurrentDate.getMonth();

    const currentMonthEvents = calendarEvents.filter(event => {
        if (!event.date) return false;
        const parts = String(event.date).split('-');
        if (parts.length < 2) return false;
        const eventYear = parseInt(parts[0], 10);
        const eventMonth = parseInt(parts[1], 10) - 1; // 0-based
        return eventYear === year && eventMonth === month;
    });

    // Sort events by date and time (lexicográfica sobre YYYY-MM-DD)
    currentMonthEvents.sort((a, b) => {
        const dateCompare = String(a.date).localeCompare(String(b.date));
        if (dateCompare !== 0) return dateCompare;
        return (a.time || '').localeCompare(b.time || '');
    });

    if (currentMonthEvents.length === 0) {
        calendarEventsContainer.innerHTML = `
            <div class="no-events-message">
                <i class="bi bi-calendar-x"></i>
                <p>No hay eventos este mes</p>
            </div>
        `;
    } else {
        calendarEventsContainer.innerHTML = currentMonthEvents.map(event => {
            let day = '';
            if (event.date) {
                const parts = String(event.date).split('-');
                day = parts.length === 3 ? parseInt(parts[2], 10) : '';
            }
            return `
            <div class="calendar-event">
                <div class="event-date">${day}</div>
                <div class="event-content">
                    <div class="event-title">${event.title}</div>
                    <div class="event-time">${event.time || 'Todo el día'}</div>
                </div>
                ${canDeleteCalendarEvent(event) ? `
                <button type="button" class="calendar-event-delete" title="Eliminar evento"
                        data-event-id="${event.id}" onclick="deleteCalendarEvent(this.dataset.eventId)">
                    <i class="bi bi-trash"></i>
                </button>` : ''}
            </div>
        `;
        }).join('');
    }
}

// Initialize small calendar
async function initializeSmallCalendar() {
    await loadCalendarEventsFromDB();
    console.log('📅 Eventos cargados:', calendarEvents);

    renderSmallCalendar();
    showCalendarEvents();
}

// Load events from database (tabla events)
async function loadCalendarEventsFromDB() {
    localStorage.removeItem('dashboardCalendarEvents');
    try {
        const userId = getCurrentUserId();

        const eventsResponse = API?.Events?.getAll
            ? await API.Events.getAll()
            : { success: false, data: [] };
        const membersResponse = API?.TeamMembers?.getAll
            ? await API.TeamMembers.getAll()
            : { success: false, data: [] };

        // Notificaciones del usuario actual (para vincular eventos aunque scope/team_id no existan)
        const apiBaseUrl = (typeof window !== 'undefined' && (window.API_BASE_URL || window.APP_CONFIG?.API_BASE_URL))
            ? (window.API_BASE_URL || window.APP_CONFIG.API_BASE_URL)
            : (typeof window !== 'undefined' ? window.location.origin : '');

        let notificationEventIds = new Set();
        try {
            const notifResponse = await window.authenticatedFetch(`${apiBaseUrl}/api/notifications?user_id=${userId}`);
            if (notifResponse.ok) {
                const notifResult = await notifResponse.json();
                const notifs = notifResult.success && Array.isArray(notifResult.data) ? notifResult.data : [];
                notificationEventIds = new Set(
                    notifs
                        .map(n => n.metadata && n.metadata.event_id)
                        .filter(id => !!id)
                        .map(id => String(id))
                );
            }
        } catch (e) {
            console.warn('⚠️ No se pudieron cargar notificaciones para vincular eventos:', e);
        }

        // Equipos a los que pertenece el usuario actual
        const myTeamIds = new Set(
            (membersResponse.success && Array.isArray(membersResponse.data) ? membersResponse.data : [])
                .filter(tm => String(tm.user_id) === String(userId))
                .map(tm => String(tm.team_id))
        );

        const dbEvents = (eventsResponse.success && Array.isArray(eventsResponse.data) ? eventsResponse.data : [])
            .filter(ev => {
                if (String(ev.created_by) === String(userId)) return true;
                const evScope = String(ev.scope || '').toLowerCase();
                if (evScope === 'team' && ev.team_id && myTeamIds.has(String(ev.team_id))) return true;
                // Fallback: si hay una notificación para este usuario ligada al evento, también debe verlo
                if (notificationEventIds.has(String(ev.id))) return true;
                return false;
            })
            .map(ev => {
                // Normalizar fecha a YYYY-MM-DD para evitar problemas de zona horaria / formato
                let normalizedDate = null;
                if (ev.date instanceof Date) {
                    normalizedDate = formatDateLocal(ev.date);
                } else if (ev.date) {
                    const iso = String(ev.date);
                    normalizedDate = iso.length >= 10 ? iso.slice(0, 10) : iso;
                }

                return {
                    id: ev.id,
                    date: normalizedDate,
                    title: ev.title,
                    time: ev.time ? String(ev.time).slice(0, 5) : null,
                    description: ev.description || '',
                    scope: ev.scope || 'personal',
                    teamId: ev.team_id || null,
                    createdAt: ev.created_at,
                    createdBy: ev.created_by || null
                };
            });

        calendarEvents = dbEvents;
    } catch (error) {
        console.error('❌ Error cargando eventos del calendario desde BD:', error);
        calendarEvents = [];
    }
}

// Render small calendar
function renderSmallCalendar() {
    const calendarGrid = document.getElementById('dashboardCalendarGrid');
    if (!calendarGrid) return;

    const year = calendarCurrentDate.getFullYear();
    const month = calendarCurrentDate.getMonth();

    // Update month display
    const months = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
        'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
    document.getElementById('currentMonth').textContent = `${months[month]} ${year}`;

    // Clear previous calendar
    calendarGrid.innerHTML = '';

    // Add day headers
    const daysOfWeek = ['D', 'L', 'M', 'X', 'J', 'V', 'S'];
    daysOfWeek.forEach(day => {
        const header = document.createElement('div');
        header.className = 'calendar-day-header';
        header.textContent = day;
        calendarGrid.appendChild(header);
    });

    // Get first day of month and last day
    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 1, 0);
    const startDate = new Date(firstDay);
    startDate.setDate(startDate.getDate() - firstDay.getDay());

    // Generate calendar days
    const currentDay = new Date(startDate);
    const today = new Date();

    for (let i = 0; i < 35; i++) { // 5 weeks * 7 days
        const dayElement = document.createElement('div');
        dayElement.className = 'calendar-day';

        // Check if it's today
        if (currentDay.toDateString() === today.toDateString()) {
            dayElement.classList.add('today');
        }

        // Check if it's other month
        if (currentDay.getMonth() !== month) {
            dayElement.classList.add('other-month');
        }

        // Check if has events
        const dayEvents = getSmallCalendarEventsForDay(currentDay);
        if (dayEvents.length > 0) {
            dayElement.classList.add('has-event');
        }

        // Add day number
        dayElement.textContent = currentDay.getDate();

        // Add click event - capture the specific date for this day
        const dayDate = new Date(currentDay); // Create a copy of the current date
        dayElement.addEventListener('click', function () {
            handleSmallCalendarDayClick(dayDate);
        });

        calendarGrid.appendChild(dayElement);
        currentDay.setDate(currentDay.getDate() + 1);
    }
}

// Handle calendar day click
function handleSmallCalendarDayClick(date) {
    selectedDate = date;
    console.log('📅 Fecha seleccionada:', date);
    console.log('📅 Fecha formateada:', formatDateLocal(date));

    const dateStr = date.toLocaleDateString('es-ES', {
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric'
    });

    console.log('📅 Fecha en español:', dateStr);

    const dayEvents = getSmallCalendarEventsForDay(date);

    // Create modal content
    const modalHtml = `
        <div class="calendar-event-modal" id="calendarEventModal">
            <div class="modal-backdrop" onclick="closeCalendarEventModal()"></div>
            <div class="modal-content">
                <div class="modal-header">
                    <h4>${dateStr}</h4>
                    <button class="close-btn" onclick="closeCalendarEventModal()">&times;</button>
                </div>
                <div class="modal-body">
                    <div class="event-actions">
                        <button class="event-action-btn" onclick="showDayEvents()">
                            <i class="bi bi-calendar-event"></i>
                            <span>Ver Eventos</span>
                        </button>
                        <button class="event-action-btn" onclick="showCreateEventForm()">
                            <i class="bi bi-plus-circle"></i>
                            <span>Crear Evento</span>
                        </button>
                    </div>
                    
                    <!-- Events List (hidden by default) -->
                    <div id="eventsList" class="events-list" style="display: none;">
                        <h5>Eventos del día</h5>
                        <div class="events-container">
                            ${buildDayEventsHtml(dayEvents)}
                        </div>
                    </div>
                    
                    <!-- Create Event Form (hidden by default) -->
                    <div id="createEventForm" class="create-event-form" style="display: none;">
                        <h5>Crear Nuevo Evento</h5>
                        <form id="newEventForm" onsubmit="saveNewEvent(event)">
                            <div class="form-group">
                                <label>¿Para quién es este evento?</label>
                                <div class="event-scope-options">
                                    <label class="scope-option">
                                        <input type="radio" name="eventScope" value="personal" checked>
                                        <span>Solo para mí</span>
                                    </label>
                                    <label class="scope-option">
                                        <input type="radio" name="eventScope" value="team">
                                        <span>Para un equipo</span>
                                    </label>
                                </div>
                            </div>
                            <div class="form-group" id="eventTeamContainer" style="display: none;">
                                <label for="eventTeam">Equipo</label>
                                <select id="eventTeam">
                                    <option value="">Selecciona un equipo...</option>
                                </select>
                            </div>
                            <div class="form-group">
                                <label for="eventTitle">Título del Evento</label>
                                <input type="text" id="eventTitle" required placeholder="Ej: Reunión importante">
                            </div>
                            <div class="form-group">
                                <label for="eventTime">Hora</label>
                                <input type="time" id="eventTime" required>
                            </div>
                            <div class="form-group">
                                <label for="eventDescription">Descripción (opcional)</label>
                                <textarea id="eventDescription" rows="3" placeholder="Agregar detalles..."></textarea>
                            </div>
                            <div class="form-actions">
                                <button type="button" class="btn-cancel" onclick="closeCalendarEventModal()">Cancelar</button>
                                <button type="submit" class="btn-save">Guardar Evento</button>
                            </div>
                        </form>
                    </div>
                </div>
            </div>
        </div>
    `;

    // Remove existing modal if any
    const existingModal = document.getElementById('calendarEventModal');
    if (existingModal) {
        existingModal.remove();
    }

    // Add modal to body
    document.body.insertAdjacentHTML('beforeend', modalHtml);

    // Inicializar formulario de evento (alcance y equipos)
    setupCalendarEventForm();

    // Show modal with animation
    setTimeout(() => {
        document.getElementById('calendarEventModal').classList.add('show');
    }, 10);
}

function setupCalendarEventForm() {
    const scopeInputs = document.querySelectorAll('input[name="eventScope"]');
    const teamContainer = document.getElementById('eventTeamContainer');
    const teamSelect = document.getElementById('eventTeam');

    if (!scopeInputs.length || !teamContainer) {
        return;
    }

    const updateVisibility = () => {
        const selected = document.querySelector('input[name="eventScope"]:checked');
        const value = selected ? selected.value : 'personal';

        if (value === 'team') {
            teamContainer.style.display = '';
            if (teamSelect && !teamSelect.dataset.loaded) {
                loadCalendarTeams(teamSelect);
            }
        } else {
            teamContainer.style.display = 'none';
        }
    };

    scopeInputs.forEach(input => {
        input.addEventListener('change', updateVisibility);
    });

    updateVisibility();
}

// Rol cliente: solo puede ver/crear eventos en los equipos a los que está asignado
function isClienteRole() {
    return String(window.currentUser?.role || '').trim().toLowerCase() === 'cliente';
}

// IDs de equipos a los que pertenece el usuario actual (tabla team_members)
async function getAssignedTeamIds() {
    const userId = getCurrentUserId();
    const membersResponse = API?.TeamMembers?.getAll
        ? await API.TeamMembers.getAll()
        : { success: false, data: [] };
    const members = membersResponse && membersResponse.success && Array.isArray(membersResponse.data)
        ? membersResponse.data
        : [];

    return new Set(
        members
            .filter(tm => userId && String(tm.user_id) === String(userId))
            .map(tm => String(tm.team_id))
            .filter(Boolean)
    );
}

async function loadCalendarTeams(selectElement) {
    if (!selectElement) return;

    try {
        selectElement.innerHTML = '<option value="">Cargando equipos...</option>';

        const response = API?.Teams?.getAll
            ? await API.Teams.getAll()
            : { success: false, data: [] };

        if (!response) {
            console.warn('⚠️ API.Teams no disponible en loadCalendarTeams, usando lista vacía');
        }

        let teams = response.success && Array.isArray(response.data) ? response.data : [];

        if (isClienteRole()) {
            const assignedTeamIds = await getAssignedTeamIds();
            teams = teams.filter(team => assignedTeamIds.has(String(team.id)));
        }

        if (!teams.length) {
            selectElement.innerHTML = `<option value="">${isClienteRole() ? 'No tienes equipos asignados' : 'No hay equipos disponibles'}</option>`;
            selectElement.dataset.loaded = 'true';
            return;
        }

        selectElement.innerHTML = [
            '<option value="">Selecciona un equipo...</option>',
            ...teams.map(team => `<option value="${team.id}">${team.name || 'Equipo sin nombre'}</option>`)
        ].join('');

        selectElement.dataset.loaded = 'true';
    } catch (error) {
        console.error('❌ Error cargando equipos para el calendario:', error);
        selectElement.innerHTML = '<option value="">Error al cargar equipos</option>';
        selectElement.dataset.loaded = 'true';
    }
}

// Show events list
function showDayEvents() {
    document.getElementById('eventsList').style.display = 'block';
    document.getElementById('createEventForm').style.display = 'none';
    document.querySelectorAll('.event-action-btn').forEach(btn => btn.classList.remove('active'));
    event.target.closest('.event-action-btn').classList.add('active');
}

// Show create event form
function showCreateEventForm() {
    document.getElementById('eventsList').style.display = 'none';
    document.getElementById('createEventForm').style.display = 'block';
    document.querySelectorAll('.event-action-btn').forEach(btn => btn.classList.remove('active'));
    event.target.closest('.event-action-btn').classList.add('active');
}

// Close calendar event modal
function closeCalendarEventModal() {
    const modal = document.getElementById('calendarEventModal');
    if (modal) {
        modal.classList.remove('show');
        setTimeout(() => modal.remove(), 300);
    }
}

// Save new event
async function saveNewEvent(e) {
    e.preventDefault();

    const title = document.getElementById('eventTitle').value;
    const time = document.getElementById('eventTime').value;
    const description = document.getElementById('eventDescription').value;

    // Alcance del evento
    const scopeInput = document.querySelector('input[name="eventScope"]:checked');
    const scope = scopeInput ? scopeInput.value : 'personal';
    const teamSelect = document.getElementById('eventTeam');
    const teamId = scope === 'team' && teamSelect ? (teamSelect.value || null) : null;

    if (scope === 'team' && !teamId) {
        showError('Selecciona un equipo para el evento');
        return;
    }

    // Validación adicional: el cliente solo puede crear eventos en sus equipos asignados
    if (scope === 'team' && isClienteRole()) {
        const assignedTeamIds = await getAssignedTeamIds();
        if (!assignedTeamIds.has(String(teamId))) {
            showError('No tienes permiso para crear eventos en este equipo');
            return;
        }
    }

    console.log('📅 selectedDate al guardar:', selectedDate);
    console.log('📅 selectedDate formateada:', selectedDate ? formatDateLocal(selectedDate) : 'NULL');

    const newEvent = {
        id: Date.now().toString(),
        date: formatDateLocal(selectedDate),
        title: title,
        time: time,
        description: description,
        scope: scope,
        teamId: teamId,
        createdAt: new Date().toISOString(),
        createdBy: getCurrentUserId()
    };

    console.log('📅 Evento a guardar:', newEvent);

    // Guardar en la base de datos (tabla events)
    try {
        const payload = {
            title: title,
            description: description || null,
            date: newEvent.date,
            time: time || null,
            type: 'meeting',
            all_day: !time,
            scope: scope,
            team_id: teamId,
            created_by: getCurrentUserId()
        };

        const response = API?.Events?.create
            ? await API.Events.create(payload)
            : { success: false };

        if (response && response.success && response.data) {
            newEvent.id = response.data.id || newEvent.id;
            console.log('✅ Evento guardado en BD:', response.data);
        } else {
            console.error('❌ No se pudo guardar el evento en BD:', response && response.error);
            showError('No se pudo guardar el evento en la base de datos');
            return;
        }
    } catch (error) {
        console.error('❌ Error guardando evento en BD:', error);
        showError('No se pudo guardar el evento en la base de datos');
        return;
    }

    // Add to calendar events
    calendarEvents.push(newEvent);

    // Refresh calendar
    renderSmallCalendar();
    showCalendarEvents();

    // Close modal
    closeCalendarEventModal();

    // Show success message
    showSuccess('Evento creado exitosamente');

    // Notificar a los miembros del equipo (sin bloquear la UI)
    if (scope === 'team' && teamId) {
        notifyTeamMembers(newEvent, teamId);
    }
}

// Notificar a los miembros del equipo sobre el nuevo evento
async function notifyTeamMembers(event, teamId) {
    try {
        const membersResponse = API?.TeamMembers?.getAll
            ? await API.TeamMembers.getAll()
            : { success: false, data: [] };
        const members = membersResponse.success && Array.isArray(membersResponse.data) ? membersResponse.data : [];

        const currentUserId = getCurrentUserId();
        const memberIds = members
            .filter(tm => tm.team_id === teamId)
            .map(tm => tm.user_id)
            .filter(id => id && id !== currentUserId);

        if (!memberIds.length) {
            console.log('📅 No hay otros miembros en el equipo para notificar');
            return;
        }

        // Nombre del equipo para el mensaje (opcional)
        let teamName = '';
        try {
            const teamResponse = API?.Teams?.getById ? await API.Teams.getById(teamId) : null;
            teamName = teamResponse?.data?.name || '';
        } catch (e) { /* sin nombre de equipo, se omite */ }

        // Nombre de quien creó el evento
        let creatorName = '';
        try {
            creatorName = API?.getCurrentUserName
                ? (await API.getCurrentUserName()) || ''
                : (window.currentUser?.full_name || window.currentUser?.name || '');
        } catch (e) { /* sin nombre, se omite */ }

        const apiBaseUrl = (typeof window !== 'undefined' && (window.API_BASE_URL || window.APP_CONFIG?.API_BASE_URL))
            ? (window.API_BASE_URL || window.APP_CONFIG.API_BASE_URL)
            : (typeof window !== 'undefined' ? window.location.origin : '');

        const dateObj = new Date(event.date + 'T00:00:00');
        const dateStr = dateObj.toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' });
        const timeStr = event.time ? ` a las ${event.time}` : '';
        const notificationTitle = `${creatorName ? `${creatorName} creó` : 'Se creó'} un nuevo evento${teamName ? ` en ${teamName}` : ''}: "${event.title}"`;
        const notificationMessage = `Evento programado para el ${dateStr}${timeStr}${teamName ? ` en el equipo ${teamName}` : ''}.`;

        for (const memberId of memberIds) {
            try {
                await window.authenticatedFetch(`${apiBaseUrl}/api/notifications`, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'user-id': memberId
                    },
                    body: JSON.stringify({
                        title: notificationTitle,
                        message: notificationMessage,
                        type: 'activity',
                        metadata: {
                            event_id: event.id,
                            team_id: teamId,
                            date: event.date,
                            time: event.time || null
                        }
                    })
                });
            } catch (err) {
                console.warn('⚠️ Error notificando al miembro', memberId, err);
            }
        }

        console.log(`✅ Notificación de evento enviada a ${memberIds.length} miembro(s)`);
    } catch (error) {
        console.warn('⚠️ Error notificando evento al equipo:', error);
    }
}

// Format date to local YYYY-MM-DD (preserves local timezone)
function formatDateLocal(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

// Format notification timestamp as relative time
function formatNotificationRelativeTime(isoDate) {
    if (!isoDate) return '';
    const diffMs = Date.now() - new Date(isoDate).getTime();
    const minutes = Math.floor(diffMs / 60000);
    if (minutes < 1) return 'Ahora mismo';
    if (minutes < 60) return `Hace ${minutes} minuto${minutes !== 1 ? 's' : ''}`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `Hace ${hours} hora${hours !== 1 ? 's' : ''}`;
    const days = Math.floor(hours / 24);
    return `Hace ${days} día${days !== 1 ? 's' : ''}`;
}

// ===== Eliminar eventos del calendario =====

// Escapa texto para insertarlo de forma segura en HTML
function escapeCalendarHtml(text) {
    return String(text ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

// Solo puede eliminar el creador del evento (o un admin)
function canDeleteCalendarEvent(event) {
    const userId = getCurrentUserId();
    if (window.currentUser?.role === 'admin') return true;
    return !!event && !!event.createdBy && !!userId && String(event.createdBy) === String(userId);
}

// HTML de la lista de eventos de un día (usado por el modal)
function buildDayEventsHtml(dayEvents) {
    if (!dayEvents || dayEvents.length === 0) {
        return '<p class="no-events">No hay eventos para este día</p>';
    }
    return dayEvents.map(event => `
        <div class="event-item">
            <div class="event-item-info">
                <div class="event-time">${escapeCalendarHtml(event.time || 'Todo el día')}</div>
                <div class="event-title">${escapeCalendarHtml(event.title)}</div>
                <div class="event-description">${escapeCalendarHtml(event.description || '')}</div>
            </div>
            ${canDeleteCalendarEvent(event) ? `
            <button type="button" class="event-delete-btn" title="Eliminar evento"
                    data-event-id="${escapeCalendarHtml(event.id)}"
                    onclick="deleteCalendarEvent(this.dataset.eventId)">
                <i class="bi bi-trash"></i>
            </button>` : ''}
        </div>
    `).join('');
}

// Eliminar un evento (BD + pantalla)
async function deleteCalendarEvent(eventId) {
    const event = calendarEvents.find(ev => String(ev.id) === String(eventId));
    if (!event) {
        showError('No se encontró el evento');
        return;
    }

    if (!canDeleteCalendarEvent(event)) {
        showError('Solo quien creó el evento puede eliminarlo');
        return;
    }

    if (!confirm(`¿Quieres eliminar el evento "${event.title}"?\nEsta acción no se puede deshacer.`)) {
        return;
    }

    try {
        // Se usa el cliente de Supabase directamente (y no API.Events.delete) porque
        // API.Events.delete siempre responde "success" aunque la BD no borre nada.
        const client = window.getSupabaseClient
            ? await window.getSupabaseClient()
            : window.supabaseClient;

        if (!client) {
            showError('No hay conexión con la base de datos');
            return;
        }

        const { data, error } = await client
            .from('events')
            .delete()
            .eq('id', event.id)
            .select('id');

        if (error) throw error;

        // Si no se borró ninguna fila, la BD (permisos/RLS) no lo permitió
        if (!data || data.length === 0) {
            showError('No tienes permiso para eliminar este evento');
            return;
        }
    } catch (error) {
        console.error('❌ Error eliminando evento en BD:', error);
        showError('No se pudo eliminar el evento');
        return;
    }

    // Quitarlo de la memoria y refrescar todo
    calendarEvents = calendarEvents.filter(ev => String(ev.id) !== String(eventId));
    renderSmallCalendar();
    showCalendarEvents();

    // Si el modal del día está abierto, refrescar su lista
    const modalContainer = document.querySelector('#calendarEventModal .events-container');
    if (modalContainer && selectedDate) {
        modalContainer.innerHTML = buildDayEventsHtml(getSmallCalendarEventsForDay(selectedDate));
    }

    showSuccess('Evento eliminado');
}

// Get events for day
function getSmallCalendarEventsForDay(date) {
    const dateStr = formatDateLocal(date);
    return calendarEvents.filter(event => event.date === dateStr);
}

// Navigation functions
function previousMonth() {
    calendarCurrentDate.setMonth(calendarCurrentDate.getMonth() - 1);
    renderSmallCalendar();
    showCalendarEvents();
}

function nextMonth() {
    calendarCurrentDate.setMonth(calendarCurrentDate.getMonth() + 1);
    renderSmallCalendar();
    showCalendarEvents();
}

// ===== Notificaciones en (casi) tiempo real =====
let notificationChannel = null;
let notificationPollInterval = null;
let lastKnownNotificationTime = null;

// Suscripción Realtime a inserts en la tabla notifications del usuario
async function setupNotificationRealtime() {
    try {
        const userId = getCurrentUserId();
        const client = window.supabaseClient;

        if (!userId || !client || typeof client.channel !== 'function') {
            startNotificationPolling();
            return;
        }

        notificationChannel = client
            .channel(`notifications-${userId}`)
            .on('postgres_changes', {
                event: 'INSERT',
                schema: 'public',
                table: 'notifications',
                filter: `user_id=eq.${userId}`
            }, () => {
                console.log('🔔 Nueva notificación recibida (realtime)');
                updateNotificationBadge();
                if (typeof showToast === 'function') {
                    showToast('Tienes una nueva notificación', 'info');
                }
            })
            .subscribe(status => {
                console.log('📡 Realtime notifications status:', status);
                if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
                    startNotificationPolling();
                }
            });
    } catch (error) {
        console.warn('⚠️ Realtime no disponible, usando polling:', error);
        startNotificationPolling();
    }
}

// Polling ligero de respaldo: revisa si hay notificaciones más nuevas
function startNotificationPolling() {
    if (notificationPollInterval) return;

    notificationPollInterval = setInterval(checkForNewNotifications, 60000);
}

async function checkForNewNotifications() {
    try {
        const userId = getCurrentUserId();
        if (!userId) return;

        const apiBaseUrl = (typeof window !== 'undefined' && (window.API_BASE_URL || window.APP_CONFIG?.API_BASE_URL))
            ? (window.API_BASE_URL || window.APP_CONFIG.API_BASE_URL)
            : (typeof window !== 'undefined' ? window.location.origin : '');

        const response = await window.authenticatedFetch(`${apiBaseUrl}/api/notifications?user_id=${userId}`);
        if (!response.ok) return;

        const result = await response.json();
        const list = result.success && Array.isArray(result.data) ? result.data : [];
        const latest = list.length ? list[0].created_at : null;

        if (lastKnownNotificationTime === null) {
            lastKnownNotificationTime = latest;
            return;
        }

        if (latest && new Date(latest) > new Date(lastKnownNotificationTime)) {
            lastKnownNotificationTime = latest;
            console.log('🔔 Nueva notificación detectada (polling)');
            updateNotificationBadge();
            if (typeof showToast === 'function') {
                showToast('Tienes una nueva notificación', 'info');
            }
        }
    } catch (error) {
        // Silencioso: es un chequeo en segundo plano
    }
}

// Initialize calendar when dashboard loads
document.addEventListener('DOMContentLoaded', function () {
    setTimeout(() => {
        initializeSmallCalendar();
        setupNotificationRealtime();
        startNotificationPolling();
    }, 1000);
});


// ✅ Logout delegado a auth-guard.js
// La función window.logout() está definida en auth-guard.js
// No duplicar aquí para evitar conflictos de scope

// ✅ ELIMINADO: applyRoleRestrictions()
// Las restricciones de rol se aplican ÚNICAMENTE en auth-guard.js y páginas específicas.
// El dashboard carga para cualquier usuario autenticado activo sin validación adicional de rol.
