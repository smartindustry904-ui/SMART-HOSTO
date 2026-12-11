import { useState, useEffect } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { db } from '../src/firebase';
import { CustomRole, User } from '../types';
import { DEFAULT_ROLES, mergeRolesWithDefaults } from '../constants/rbac';
import { getActiveTenantId, belongsToTenant } from '../src/utils/tenant';

let globalCachedRoles: CustomRole[] = [...DEFAULT_ROLES];

function readCachedRolesForTenant(tenantId: string): CustomRole[] {
  try {
    const cached =
      localStorage.getItem(`hospital_roles_cache_${tenantId}`) ||
      localStorage.getItem('hospital_roles_cache');
    if (cached) {
      const parsed = JSON.parse(cached);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return mergeRolesWithDefaults(parsed);
      }
    }
  } catch {}
  return mergeRolesWithDefaults([]);
}

export function getCachedCustomRoles(): CustomRole[] {
  return globalCachedRoles.length > 0 ? globalCachedRoles : DEFAULT_ROLES;
}

export function useCustomRoles(user?: User | null) {
  const activeTenantId = getActiveTenantId(user);
  const [roles, setRoles] = useState<CustomRole[]>(() => {
    const initial = readCachedRolesForTenant(activeTenantId);
    globalCachedRoles = initial;
    return initial;
  });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const cached = readCachedRolesForTenant(activeTenantId);
    globalCachedRoles = cached;
    setRoles(cached);

    const unsub = onSnapshot(collection(db, 'hospital_roles'), (snap) => {
      const allRoles = snap.docs.map(d => ({ ...(d.data() as any), _docId: d.id, id: (d.data() as any)?.id || d.id } as CustomRole));
      const tenantRoles = allRoles.filter(r => belongsToTenant(r, activeTenantId));

      // Always merge tenant overrides on top of all baseline default system roles
      const finalRoles = mergeRolesWithDefaults(tenantRoles);
      globalCachedRoles = finalRoles;
      setRoles(finalRoles);
      setLoading(false);
      try {
        localStorage.setItem(`hospital_roles_cache_${activeTenantId}`, JSON.stringify(finalRoles));
        localStorage.setItem('hospital_roles_cache', JSON.stringify(finalRoles));
      } catch {}
    }, (err) => {
      console.warn("Notice: Error listening to hospital_roles:", err);
      setLoading(false);
    });

    return () => unsub();
  }, [activeTenantId]);

  return { roles, loading };
}
