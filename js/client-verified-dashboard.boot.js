/**
 * Client Verified Dashboard boot — UI routing, profile, Leaflet map
 */
(function () {
  'use strict';

  function clientSessionReady() {
    if (typeof isClientLoggedIn === 'function' && isClientLoggedIn()) return true;
    try {
      if (sessionStorage.getItem('farmez_just_logged_in_client') === '1') {
        sessionStorage.removeItem('farmez_just_logged_in_client');
        return true;
      }
    } catch (e) { /* ignore */ }
    return false;
  }

  if (!clientSessionReady()) {
    try { sessionStorage.setItem('farmez_resume_reload', '1'); } catch (e) { /* ignore */ }
    var clientBootLeft = false;
    function leaveOrReloadClient() {
      if (clientBootLeft) return;
      clientBootLeft = true;
      if (clientSessionReady()) {
        window.location.reload();
        return;
      }
      try { sessionStorage.removeItem('farmez_resume_reload'); } catch (e) { /* ignore */ }
      window.location.replace('Client_login.html');
    }
    window.addEventListener('farmez-auth-resume', leaveOrReloadClient);
    window.setTimeout(leaveOrReloadClient, 4500);
    return;
  }
  try { sessionStorage.removeItem('farmez_resume_reload'); } catch (e) { /* ignore */ }

  const isApproved = typeof isClientApprovedInStorage === 'function' && isClientApprovedInStorage();
  if (!isApproved) {
    let tries = 0;
    const timer = setInterval(() => {
      const api = window.farmezAPI;
      if (!api || typeof api.checkStatus !== 'function') {
        tries += 1;
        if (tries > 30) {
          clearInterval(timer);
          window.location.replace('Client_Dashboard.html');
        }
        return;
      }
      clearInterval(timer);
      const stored = typeof parseStoredClient === 'function' ? parseStoredClient() : null;
      if (!stored || !stored.id) {
        window.location.replace('Client_Dashboard.html');
        return;
      }
      api.checkStatus(stored.id, 'client').then((data) => {
        const status = typeof normalizeAccountStatus === 'function'
          ? normalizeAccountStatus(data && data.status, data && data.is_verified)
          : 'pending';
        if (status !== 'approved') {
          window.location.replace('Client_Dashboard.html');
          return;
        }
        let raw = {};
        try { raw = JSON.parse(localStorage.getItem('farmez_user') || '{}'); } catch (e) { raw = {}; }
        if (typeof persistClientSession === 'function') {
          persistClientSession(Object.assign({}, raw, data, { status: 'approved', is_verified: true }), raw.email);
        }
        window.location.reload();
      }).catch(() => {
        window.location.replace('Client_Dashboard.html');
      });
    }, 100);
    return;
  }

  document.getElementById('sidebar')?.classList.remove('close');

  const views = {
    dashboard: document.getElementById('dashboardView'),
    requests: document.getElementById('requestsView'),
    matching: document.getElementById('multiMatchView'),
    crew: document.getElementById('crewView'),
    contracts: document.getElementById('contractsView'),
    messages: document.getElementById('messagesView'),
    analytics: document.getElementById('analyticsView'),
    profile: document.getElementById('profileView'),
    help: document.getElementById('helpView'),
  };

  function showView(viewId) {
    Object.keys(views).forEach((key) => {
      if (views[key]) views[key].style.display = 'none';
    });
    const lockedView = document.getElementById('featureLockedView');
    if (lockedView) lockedView.style.display = 'none';
    if (views[viewId]) views[viewId].style.display = 'block';
    document.querySelectorAll('.nav-links li[data-tab]').forEach((li) => li.classList.remove('active'));
    document.querySelector(`.nav-links li[data-tab="${viewId}"]`)?.classList.add('active');
    if (viewId === 'profile') loadProfileData();
    try { sessionStorage.setItem('farmez_client_active_view', viewId); } catch (e) { /* ignore */ }
    const refreshViews = ['dashboard', 'requests', 'matching', 'crew', 'contracts', 'messages', 'analytics'];
    if (window.clientPortalRefresh && refreshViews.includes(viewId)) {
      Promise.resolve(window.clientPortalRefresh());
    }
  }

  const featureLock = window.FarmEZFeatureLock?.init({
    role: 'client',
    isApproved,
    views,
    showViewFn: showView,
    lockedActionSelectors: [
      '#floatingPostBtn',
      '#requestsPostBtn',
      '#viewAllLink',
      '#viewMatchedLink',
      '#editProfileBtn',
      '#updateDocsBtn',
      '.agency-card-select',
      '.btn-primary-modal',
    ],
  }) || { isLocked: false, showView };

  const routeShowView = featureLock.showView;
  const requestedView = new URLSearchParams(window.location.search).get('view');
  window.clientPortalShowView = routeShowView;

  document.getElementById('sidebarLogo')?.addEventListener('click', () => {
    routeShowView('dashboard');
  });

  document.querySelectorAll('.nav-links li[data-tab]').forEach((tab) => {
    tab.addEventListener('click', (e) => {
      e.preventDefault();
      routeShowView(tab.getAttribute('data-tab'));
    });
  });

  document.getElementById('lockedBackDashboardBtn')?.addEventListener('click', (e) => {
    e.preventDefault();
    routeShowView('dashboard');
  });

  let clientProfile = {
    fullName: '',
    phone: '',
    email: '',
    farmLocation: '',
    idStatus: 'Verified',
    verificationStatus: 'Approved',
  };

  function firstFilled(values) {
    const found = (values || []).find((value) => value != null && String(value).trim() !== '');
    return found == null ? '' : String(found).trim();
  }

  function profileFromUser(user) {
    const record = user || {};
    return {
      fullName: firstFilled([record.full_name, record.fullName, record.name]),
      phone: firstFilled([record.contact, record.contact_number, record.phone]),
      email: firstFilled([record.email]),
      farmLocation: firstFilled([record.farm_location, record.farmLocation, record.location]),
    };
  }

  async function loadProfileData() {
    let user = {};
    try { user = JSON.parse(localStorage.getItem('farmez_user') || '{}'); } catch (e) { user = {}; }
    let profile = profileFromUser(user);
    if (user.id && window.farmezAPI?.getClient && (!profile.phone || !profile.farmLocation || !profile.fullName)) {
      try {
        const remote = await window.farmezAPI.getClient(String(user.id));
        if (remote) {
          profile = profileFromUser({ ...user, ...remote, id: user.id });
          if (typeof persistClientSession === 'function') persistClientSession({ ...user, ...remote, id: user.id }, profile.email || user.email);
        }
      } catch (e) { /* keep the saved session */ }
    }
    clientProfile.fullName = profile.fullName;
    clientProfile.phone = profile.phone;
    clientProfile.email = profile.email;
    clientProfile.farmLocation = profile.farmLocation;
    const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val || '—'; };
    set('profileFullName', clientProfile.fullName);
    set('profilePhone', clientProfile.phone);
    set('profileEmail', clientProfile.email);
    set('profileFarmLocation', clientProfile.farmLocation);
    const initials = clientProfile.fullName.split(' ').map((n) => n[0]).join('').toUpperCase();
    set('profileAvatar', initials);
    const idBadge = document.getElementById('idStatusBadge');
    const verifBadge = document.getElementById('verifStatusBadge');
    const clientStatus = typeof parseStoredClient === 'function' ? parseStoredClient()?.status : 'approved';
    const isApproved = clientStatus === 'approved' || (typeof isClientApprovedInStorage === 'function' && isClientApprovedInStorage());
    if (idBadge) {
      idBadge.innerHTML = isApproved
        ? '<i class="fas fa-check-circle"></i> Verified'
        : '<i class="fas fa-clock"></i> Pending';
    }
    if (verifBadge) {
      verifBadge.innerHTML = isApproved
        ? '<i class="fas fa-check-circle"></i> Verified'
        : '<i class="fas fa-clock"></i> Pending Approval';
    }
  }

  const editModal = document.getElementById('editProfileModal');
  document.getElementById('editProfileBtn')?.addEventListener('click', () => {
    document.getElementById('editFullName').value = clientProfile.fullName;
    document.getElementById('editPhone').value = clientProfile.phone;
    document.getElementById('editEmail').value = clientProfile.email;
    document.getElementById('editFarmLocation').value = clientProfile.farmLocation;
    if (editModal) editModal.style.display = 'flex';
  });

  document.getElementById('editProfileForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    clientProfile.fullName = document.getElementById('editFullName').value;
    clientProfile.phone = document.getElementById('editPhone').value;
    clientProfile.email = document.getElementById('editEmail').value;
    clientProfile.farmLocation = document.getElementById('editFarmLocation').value;
    const user = JSON.parse(localStorage.getItem('farmez_user') || '{}');
    user.fullName = clientProfile.fullName;
    user.contact = clientProfile.phone;
    user.email = clientProfile.email;
    user.farmLocation = clientProfile.farmLocation;
    localStorage.setItem('farmez_user', JSON.stringify(user));
    loadProfileData();
    if (editModal) editModal.style.display = 'none';
    successPopup('Updated', 'Profile information updated successfully');
  });

  document.getElementById('updateDocsBtn')?.addEventListener('click', () => {
    Swal.fire({
      title: 'Update Documents',
      html: '<input type="file" id="docUpload" accept="image/*,application/pdf" class="swal2-file">',
      preConfirm: () => {
        const file = document.getElementById('docUpload')?.files?.[0];
        if (!file) Swal.showValidationMessage('Please select a file');
        return file;
      },
    }).then((res) => { if (res.isConfirmed) successPopup('Updated', 'Your documents have been updated successfully.'); });
  });

  let jobMap = null;
  let marker = null;
  let selectedLat = null;
  let selectedLng = null;
  let mapInitialized = false;

  function updateMapCoords() {
    const latEl = document.getElementById('latitude');
    const lngEl = document.getElementById('longitude');
    const display = document.getElementById('selectedCoordsDisplay');
    if (latEl) latEl.value = selectedLat;
    if (lngEl) lngEl.value = selectedLng;
    if (display && selectedLat != null && selectedLng != null) {
      display.innerHTML = '<i class="fas fa-map-pin"></i> Looking up the city…';
      const places = window.JobRequestFlow;
      const lookup = places?.cityForCoordinates
        ? places.cityForCoordinates(selectedLat, selectedLng)
        : Promise.resolve('');
      const lat = selectedLat;
      const lng = selectedLng;
      lookup.then((city) => {
        if (selectedLat !== lat || selectedLng !== lng) return;
        display.innerHTML = `<i class="fas fa-map-pin"></i> ${city || 'Pinned city'} (selected farm)`;
        window.ClientVerifiedPortal?.applyPinToActiveFarm?.(lat, lng, city || '');
      });
    } else if (selectedLat != null && selectedLng != null) {
      window.ClientVerifiedPortal?.applyPinToActiveFarm?.(selectedLat, selectedLng, '');
    }
  }

  function successPopup(title, text) {
    return Swal.fire({
      title,
      text,
      iconHtml: '<i class="fas fa-check"></i>',
      customClass: { icon: 'worker-created-mark' },
      confirmButtonText: 'OK',
      confirmButtonColor: '#1f7b3e',
    });
  }

  let mapOpening = false;

  function initModalMap() {
    if (jobMap) {
      jobMap.invalidate();
      return;
    }
    if (mapOpening || !window.FarmEZPlaceMap || typeof window.FarmEZPlaceMap.openPicker !== 'function') return;
    mapOpening = true;
    const defaultCenter = { lat: 10.645, lng: 122.948 };
    window.FarmEZPlaceMap.openPicker('jobMap', defaultCenter, {
      onChange(pos) {
        selectedLat = pos.lat;
        selectedLng = pos.lng;
        updateMapCoords();
      },
    }).then((api) => {
      mapOpening = false;
      if (!api) return;
      jobMap = api;
      marker = api;
      selectedLat = defaultCenter.lat;
      selectedLng = defaultCenter.lng;
      updateMapCoords();
      mapInitialized = true;
    });
  }

  document.getElementById('gpsBtnModal')?.addEventListener('click', function gpsLocate() {
    const btn = this;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Locating...';
    btn.disabled = true;
    if (!navigator.geolocation) {
      alert('Geolocation not supported');
      btn.disabled = false;
      btn.innerHTML = '<i class="fas fa-crosshairs"></i> Use My GPS Location';
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (jobMap) {
          jobMap.setLocation(pos.coords.latitude, pos.coords.longitude, 14);
          selectedLat = pos.coords.latitude;
          selectedLng = pos.coords.longitude;
          updateMapCoords();
        }
        btn.innerHTML = '<i class="fas fa-check"></i> Location Found';
        setTimeout(() => {
          btn.innerHTML = '<i class="fas fa-crosshairs"></i> Use My GPS Location';
          btn.disabled = false;
        }, 2000);
      },
      () => {
        alert('Could not get location');
        btn.innerHTML = '<i class="fas fa-crosshairs"></i> Use My GPS Location';
        btn.disabled = false;
      }
    );
  });

  const postJobModal = document.getElementById('postJobModal');
  function stopNumberWheel(id) {
    const el = document.getElementById(id);
    if (!el || el.dataset.wheelLock === '1') return;
    el.dataset.wheelLock = '1';
    el.addEventListener('wheel', (event) => {
      event.preventDefault();
    }, { passive: false });
  }

  function openPostJobModal() {
    stopNumberWheel('experienceYears');
    if (!document.querySelector('#farmSitesList .farm-site-card')) {
      window.ClientVerifiedPortal?.renderFarmSites?.();
    }
    if (postJobModal) postJobModal.style.display = 'flex';
    setTimeout(() => {
      if (!mapInitialized) initModalMap();
      else if (jobMap) {
        jobMap.invalidate();
        if (selectedLat == null || selectedLng == null) {
          const pos = jobMap.getPosition();
          selectedLat = pos.lat;
          selectedLng = pos.lng;
        }
        updateMapCoords();
      }
    }, 200);
  }

  document.querySelectorAll('#floatingPostBtn, #requestsPostBtn').forEach((btn) => {
    btn?.addEventListener('click', openPostJobModal);
  });

  window.addEventListener('click', (e) => {
    if (e.target === postJobModal) postJobModal.style.display = 'none';
    if (e.target === editModal) editModal.style.display = 'none';
  });

  document.getElementById('jobRequestForm')?.addEventListener('submit', (e) => {
    if (featureLock.isLocked) {
      e.preventDefault();
      featureLock.showLockToast?.('Post Job');
      return;
    }
    if (window.ClientVerifiedPortal) {
      ClientVerifiedPortal.handleJobSubmit(e);
    }
  });

  // Dashboard trend chart is owned by ClientVerifiedPortal (requests over time).
  // Avoid creating a placeholder Chart here — portal.init → renderAll binds #spendingChart.

  const clientName = (() => {
    try {
      const u = JSON.parse(localStorage.getItem('farmez_user') || '{}');
      const resolved = u.fullName || u.name || u.full_name || 'Client';
      return resolved;
    } catch (e) {
      return 'Client';
    }
  })();

  const firstName = clientName.split(' ')[0];
  const initials = clientName.split(' ').map((n) => n[0]).join('').toUpperCase().slice(0, 2);
  document.getElementById('userName').textContent = firstName;
  document.getElementById('welcomeName').textContent = firstName;
  document.getElementById('userAvatar').textContent = initials;

  const userDropdown = document.getElementById('userDropdown');
  const userInfoBtn = document.getElementById('userInfoBtn');
  function closeUserMenu() {
    userDropdown?.classList.remove('open');
    userInfoBtn?.setAttribute('aria-expanded', 'false');
  }
  userInfoBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = userDropdown?.classList.toggle('open');
    userInfoBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  document.getElementById('userMenuProfile')?.addEventListener('click', () => {
    closeUserMenu();
    routeShowView('profile');
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#userMenu')) closeUserMenu();
  });
  document.getElementById('viewAllLink')?.addEventListener('click', (e) => {
    e.preventDefault();
    if (featureLock.isLocked) {
      featureLock.showLockToast?.('Requests');
      return;
    }
    routeShowView('requests');
  });
  document.getElementById('viewMatchedLink')?.addEventListener('click', (e) => {
    e.preventDefault();
    if (featureLock.isLocked) {
      featureLock.showLockToast?.('Job Postings');
      return;
    }
    routeShowView('requests');
    window.ClientVerifiedPortal?.openLatestMatches?.();
  });
  function logoutClientSession(e) {
    e?.preventDefault();
    if (window.FarmEZSession) {
      FarmEZSession.end('Client_login.html', 'logout');
      return;
    }
    window.location.replace('Client_login.html');
  }
  document.getElementById('userMenuLogout')?.addEventListener('click', logoutClientSession);
  document.getElementById('profileLogoutBtn')?.addEventListener('click', logoutClientSession);
  function mountClientNotificationBell() {
    window.FarmEZNotifications?.mountBell({
      recipientType: 'client',
      getRecipientId: () => {
        try {
          const user = JSON.parse(localStorage.getItem('farmez_user') || '{}');
          if (user.id) return String(user.id);
        } catch (e) { /* ignore */ }
        return window.FarmEZNotifications?.resolveClientRecipient()?.id || null;
      },
      onOpen: (note) => window.ClientVerifiedPortal?.openNotification?.(note),
    });
  }

  loadProfileData();
  mountClientNotificationBell();
  window.FarmEZPendingPortal?.init({ role: 'client', isApproved });
  let savedClientView = '';
  try { savedClientView = sessionStorage.getItem('farmez_client_active_view') || ''; } catch (e) { /* ignore */ }
  const openingView = (requestedView && views[requestedView])
    ? requestedView
    : (savedClientView && views[savedClientView] ? savedClientView : 'dashboard');
  if (window.ClientVerifiedPortal) {
    ClientVerifiedPortal.init().then(() => {
      routeShowView(openingView);
    });
  } else {
    routeShowView(openingView);
  }
})();
