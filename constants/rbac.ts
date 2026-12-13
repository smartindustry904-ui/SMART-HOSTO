import { CustomRole } from '../types';

export const DEFAULT_ROLES: CustomRole[] = [
  {
    id: 'role_admin',
    name: 'Admin',
    description: 'Accès total au système',
    permissions: {
      'global': ['full_admin']
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    isSystem: true
  },
  {
    id: 'role_medecin',
    name: 'Médecin',
    description: 'Accès aux consultations, prescriptions et dossiers patients',
    permissions: {
      'module_consultation': ['read', 'write'],
      'module_hospitalisation': ['read', 'write'],
      'module_urgence': ['read', 'write'],
      'global': ['prescribe_meds', 'view_sensitive_data']
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    isSystem: true
  },
  {
    id: 'role_infirmier',
    name: 'Infirmier(ère)',
    description: 'Soins infirmiers et suivi hospitalisation',
    permissions: {
      'module_hospitalisation': ['read', 'write'],
      'module_urgence': ['read', 'write']
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    isSystem: true
  },
  {
    id: 'role_caissier',
    name: 'Caissier(ère)',
    description: 'Gestion des encaissements et facturation',
    permissions: {
      'module_caisse': ['read', 'write', 'validate'],
      'global': ['manage_billing']
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    isSystem: true
  },
  {
    id: 'role_secretaire',
    name: 'Secrétaire Accueil',
    description: 'Accueil, enregistrement et triage des patients',
    permissions: {
      'module_accueil': ['read', 'write']
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    isSystem: true
  },
  {
    id: 'role_pharmacien',
    name: 'Pharmacien(ne)',
    description: 'Gestion de la pharmacie et dispensation',
    permissions: {
      'module_pharmacie': ['read', 'write', 'validate']
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    isSystem: true
  },
  {
    id: 'role_laborantin',
    name: 'Laborantin(e)',
    description: 'Gestion des analyses médicales',
    permissions: {
      'module_laboratoire': ['read', 'write', 'validate']
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    isSystem: true
  },
  {
    id: 'role_radiologue',
    name: 'Radiologue',
    description: 'Gestion de l\'imagerie médicale',
    permissions: {
      'module_imagerie': ['read', 'write', 'validate']
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    isSystem: true
  },
  {
    id: 'role_chef_service',
    name: 'Chef de Service',
    description: 'Supervision d\'un service médical',
    permissions: {
      'module_consultation': ['read', 'write', 'validate'],
      'module_hospitalisation': ['read', 'write', 'validate'],
      'global': ['access_reports', 'view_sensitive_data']
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    isSystem: true
  },
  {
    id: 'role_comptable',
    name: 'Comptable',
    description: 'Gestion de la trésorerie, des dépenses et de la comptabilité',
    permissions: {
      'module_comptabilite': ['read', 'write', 'validate'],
      'global': ['access_reports', 'manage_billing']
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    isSystem: true
  }
];

export interface PermissionModule {
  id: string;
  label: string;
  serviceId?: string;
}

export const PERMISSION_MODULES: PermissionModule[] = [
  { id: 'module_accueil', label: 'Accueil', serviceId: 'SRV-ACCUEIL' },
  { id: 'module_consultation', label: 'Consultation', serviceId: 'SRV-CONSULTATION' },
  { id: 'module_soins_infirmiers', label: 'Soins Infirmiers', serviceId: 'SRV-INFIRMIER' },
  { id: 'module_hospitalisation', label: 'Hospitalisation', serviceId: 'SRV-HOSPITALISATION' },
  { id: 'module_pharmacie', label: 'Pharmacie', serviceId: 'SRV-PHARMACIE' },
  { id: 'module_caisse', label: 'Caisse', serviceId: 'SRV-CAISSE' },
  { id: 'module_comptabilite', label: 'Comptabilité', serviceId: 'SRV-COMPTABILITE' },
  { id: 'module_partenaires', label: 'Partenaires & Conventions', serviceId: 'SRV-PARTENAIRES' },
  { id: 'module_urgence', label: 'Urgence', serviceId: 'SRV-URGENCES' },
  { id: 'module_laboratoire', label: 'Laboratoire', serviceId: 'SRV-LABO' },
  { id: 'module_imagerie', label: 'Imagerie', serviceId: 'SRV-IMAGERIE' },
  { id: 'module_maternite', label: 'Maternité', serviceId: 'SRV-MATERNITE' },
  { id: 'module_bloc', label: 'Bloc opératoire', serviceId: 'SRV-BLOC' },
  { id: 'module_parametrage', label: 'Paramétrage (Tous les paramètres)' }
];

export const MODULE_ACTIONS = [
  { id: 'read', label: 'Lecture seule' },
  { id: 'write', label: 'Créer/Modifier' },
  { id: 'delete', label: 'Supprimer' },
  { id: 'validate', label: 'Valider/Exporter' }
];

export const GLOBAL_PERMISSIONS = [
  { id: 'view_sensitive_data', label: 'Voir dossiers patients sensibles' },
  { id: 'prescribe_meds', label: 'Prescrire médicaments' },
  { id: 'manage_billing', label: 'Gérer facturation' },
  { id: 'access_reports', label: 'Accès rapports' },
  { id: 'full_admin', label: 'Administration complète' }
];

/**
 * Returns a tenant-scoped Firestore document ID for `hospital_roles` so customizing
 * a baseline system role (e.g. `role_medecin`) in Tenant B never overwrites Tenant A.
 */
export function getTenantRoleDocId(tenantId: string, roleId: string): string {
  const cleanRoleId = String(roleId || '').trim();
  const cleanTenant = String(tenantId || '').trim();
  if (!cleanTenant || cleanTenant === 'default_hospital' || cleanTenant === 'ALL') {
    return cleanRoleId;
  }
  if (cleanRoleId.startsWith(`${cleanTenant}__`)) {
    return cleanRoleId;
  }
  return `${cleanTenant}__${cleanRoleId}`;
}

/**
 * Extracts the canonical role ID (e.g., `role_infirmier`) from a Firestore document
 * that may have been persisted with a tenant-scoped doc ID (`tenant_xxx__role_infirmier`).
 */
export function extractCanonicalRoleId(role: Partial<CustomRole> & Record<string, any>): string {
  if (role?.baseRoleId && typeof role.baseRoleId === 'string') {
    return role.baseRoleId;
  }
  const rawId = String(role?.id || '').trim();
  const sepIdx = rawId.indexOf('__');
  if (sepIdx >= 0 && rawId.slice(sepIdx + 2).length > 0) {
    return rawId.slice(sepIdx + 2);
  }
  return rawId;
}

/**
 * Always preserves the complete baseline list of default system roles and merges
 * any tenant-specific custom overrides or extra custom roles on top.
 * Prevents customizing 1 role from hiding all other default roles.
 */
export function mergeRolesWithDefaults(tenantRoles: Array<CustomRole & Record<string, any>>): CustomRole[] {
  const mergedMap = new Map<string, CustomRole & Record<string, any>>();

  // 1. Seed with full baseline default system roles
  for (const baseRole of DEFAULT_ROLES) {
    mergedMap.set(baseRole.id, {
      ...baseRole,
      permissions: { ...baseRole.permissions },
      isSystem: true,
    });
  }

  // 2. Overlay tenant-specific overrides & append custom hospital roles
  for (const saved of tenantRoles || []) {
    if (!saved || (saved as any).isDeleted === true) continue;
    const canonicalId = extractCanonicalRoleId(saved);
    if (!canonicalId) continue;

    const existingDefault = mergedMap.get(canonicalId);
    if (existingDefault) {
      mergedMap.set(canonicalId, {
        ...existingDefault,
        ...saved,
        id: canonicalId,
        baseRoleId: canonicalId,
        _docId: (saved as any)._docId || saved.id,
        isSystem: true,
        isCustomized: true,
        permissions: saved.permissions ? { ...saved.permissions } : { ...existingDefault.permissions },
      });
    } else {
      mergedMap.set(canonicalId, {
        ...saved,
        id: canonicalId,
        _docId: (saved as any)._docId || saved.id,
        isSystem: Boolean(saved.isSystem),
        permissions: saved.permissions ? { ...saved.permissions } : {},
      });
    }
  }

  return Array.from(mergedMap.values()).filter((r) => {
    const id = String(r?.id || '').toLowerCase().trim();
    const name = String(r?.name || '').toLowerCase().trim();
    return (
      id !== 'role_super_admin' &&
      id !== 'super_admin' &&
      !id.includes('super_admin') &&
      !name.includes('super admin') &&
      !name.includes('super_admin') &&
      !name.includes('superadmin')
    );
  });
}
