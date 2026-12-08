export const LEGAL_DOCS_VERSION = '1.0';
export const LEGAL_EFFECTIVE_DATE_FR = 'Décembre 2026';
export const LEGAL_EFFECTIVE_DATE_EN = 'December 2026';
export const LEGAL_STORAGE_KEY = 'smarthosto_legal_acceptance_v1';

export type LegalLang = 'FR' | 'EN';

export interface LegalSection {
  id: string;
  title: string;
  summary?: string;
  paragraphs?: string[];
  bullets?: string[];
  highlight?: {
    label: string;
    text: string;
    tone?: 'info' | 'warning' | 'emerald';
  };
}

export interface LegalDocument {
  title: string;
  subtitle: string;
  versionLabel: string;
  effectiveDate: string;
  intro: string;
  sections: LegalSection[];
}

export interface LegalAcceptanceRecord {
  accepted: boolean;
  version: string;
  acceptedAt: string;
  lang: LegalLang;
}

export function getSavedLegalAcceptance(): LegalAcceptanceRecord | null {
  try {
    const raw = localStorage.getItem(LEGAL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LegalAcceptanceRecord>;
    if (parsed && parsed.accepted === true && parsed.version === LEGAL_DOCS_VERSION) {
      return {
        accepted: true,
        version: parsed.version,
        acceptedAt: parsed.acceptedAt || new Date().toISOString(),
        lang: parsed.lang === 'EN' ? 'EN' : 'FR',
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveLegalAcceptance(lang: LegalLang): LegalAcceptanceRecord {
  const record: LegalAcceptanceRecord = {
    accepted: true,
    version: LEGAL_DOCS_VERSION,
    acceptedAt: new Date().toISOString(),
    lang,
  };
  try {
    localStorage.setItem(LEGAL_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // Ignore storage quota errors in restricted environments
  }
  return record;
}

export const TERMS_AND_EULA: Record<LegalLang, LegalDocument> = {
  FR: {
    title: "Contrat de Licence Logicielle (CLUF) & Conditions Générales d'Utilisation",
    subtitle: 'SmartHosto — Système d’Information Hospitalier (SIH)',
    versionLabel: `Version ${LEGAL_DOCS_VERSION}`,
    effectiveDate: LEGAL_EFFECTIVE_DATE_FR,
    intro:
      "Le présent Contrat de Licence Utilisateur Final (CLUF) et les Conditions Générales d'Utilisation (CGU) constituent un accord juridiquement contraignant entre l'Éditeur de SmartHosto (« l'Éditeur ») et l'établissement de santé, la clinique, le centre médical ou tout utilisateur professionnel autorisé (« l'Établissement » ou « l'Utilisateur ») installant, accédant ou utilisant l'application SmartHosto (version Web, PWA ou application Microsoft Store). En validant cet accord, vous reconnaissez avoir lu, compris et accepté l'ensemble des stipulations ci-dessous.",
    sections: [
      {
        id: 'scope',
        title: 'Article 1 — Objet & Champ d’Application',
        paragraphs: [
          "SmartHosto est une plateforme logicielle professionnelle de gestion hospitalière couvrant l'accueil patient, les consultations, les soins infirmiers, les urgences, le laboratoire, la maternité, l'hospitalisation, la pharmacie, la caisse, la comptabilité, les conventions partenaires, la gestion du personnel et le pilotage analytique (Studio BI IA).",
          "L'accès à SmartHosto est strictement réservé aux professionnels de santé, agents administratifs, comptables et administrateurs dûment habilités par un établissement de santé titulaire d'une licence active.",
        ],
      },
      {
        id: 'license',
        title: 'Article 2 — Concession de Licence Logicielle',
        paragraphs: [
          "Sous réserve du respect intégral du présent Contrat et du règlement des frais d'abonnement applicables, l'Éditeur concède à l'Établissement une licence personnelle, non exclusive, non transférable, non cessible et révocable d'utilisation du logiciel SmartHosto pour ses besoins internes exclusifs.",
        ],
        bullets: [
          "Périmètre Multi-Tenant : chaque licence est rattachée à un identifiant d'établissement unique (hospital_id) et aux modules expressément activés dans le plan souscrit.",
          "Quota d'Utilisateurs : le nombre de comptes actifs et de modules accessibles dépend du forfait souscrit par l'Établissement.",
          "Mises à jour : les correctifs de sécurité et améliorations mineures déployés sur l'infrastructure Cloud s'appliquent automatiquement aux postes connectés, y compris l'application installée via le Microsoft Store.",
        ],
      },
      {
        id: 'restrictions',
        title: 'Article 3 — Restrictions d’Utilisation & Propriété Intellectuelle',
        paragraphs: [
          "L'Éditeur demeure titulaire exclusif de tous les droits de propriété intellectuelle portant sur le logiciel SmartHosto, son code source, ses algorithmes, son architecture, ses interfaces, sa documentation et ses marques. L'Établissement conserve l'entière propriété de l'ensemble de ses données médicales, administratives et financières.",
        ],
        bullets: [
          "Il est strictement interdit de copier, modifier, décompiler, désassembler, pratiquer l'ingénierie inverse ou tenter d'extraire le code source du logiciel.",
          "Il est interdit de revendre, louer, sous-licencier ou mettre le logiciel à disposition de tiers non autorisés, ou de partager un identifiant nominatif entre plusieurs employés.",
          "Toute tentative de contournement des mécanismes de sécurité, de contrôle d'accès par rôle (RBAC) ou d'isolation multi-tenant constitue une violation grave entraînant la suspension immédiate de l'accès.",
        ],
      },
      {
        id: 'publisher-obligations',
        title: 'Article 4 — Droits et Responsabilités de l’Éditeur',
        bullets: [
          "Fourniture et Maintenance : l'Éditeur s'engage à mettre en œuvre les moyens techniques conformes aux standards de l'industrie pour assurer le bon fonctionnement, la sécurité et la maintenance évolutive de la plateforme.",
          "Sécurité Technique : maintien du chiffrement des échanges (HTTPS/TLS), du hachage cryptographique des mots de passe (PBKDF2) et du cloisonnement logique strict entre établissements.",
          "Support & Assistance : accompagnement technique selon les modalités du contrat souscrit, accessible via contact@smarthosto.com.",
          "Droit d'Évolution : l'Éditeur se réserve le droit de faire évoluer les fonctionnalités, l'interface ou les exigences techniques pour améliorer la fiabilité et la conformité réglementaire.",
        ],
      },
      {
        id: 'client-obligations',
        title: 'Article 5 — Droits et Responsabilités de l’Établissement Utilisateur',
        bullets: [
          "Gestion des Comptes & Habilitations : l'Administrateur de l'Établissement est seul responsable de la création des comptes, de l'attribution des rôles (RBAC), de la robustesse des mots de passe et de la révocation immédiate des accès en cas de départ d'un membre du personnel.",
          "Exactitude des Référentiels : l'Établissement est responsable du paramétrage et de la vérification de ses grilles tarifaires, actes médicaux, conventions partenaires, stocks pharmaceutiques et mentions légales imprimées sur les reçus.",
          "Conformité Réglementaire : l'Établissement garantit utiliser SmartHosto conformément aux lois nationales de santé publique, au secret médical, à la réglementation fiscale et aux lois sur la protection des données.",
          "Sécurité des Postes Locaux : l'Établissement doit veiller à la sécurité physique des terminaux, à la mise à jour des systèmes d'exploitation et à la déconnexion des sessions sur les postes partagés.",
        ],
      },
      {
        id: 'medical-disclaimer',
        title: 'Article 6 — Clause de Non-Substitution Médicale & Assistant IA',
        highlight: {
          label: 'AVERTISSEMENT CLINIQUE ESSENTIEL',
          tone: 'warning',
          text: "SmartHosto est un outil de gestion administrative, de documentation clinique et d'aide au pilotage. Il ne constitue ni un dispositif médical de diagnostic automatisé, ni un substitut au jugement clinique d'un praticien qualifié.",
        },
        bullets: [
          "Responsabilité Clinique Exclusive : tout diagnostic, prescription médicamenteuse, posologie, validation d'analyse de laboratoire ou décision d'hospitalisation relève de la responsabilité exclusive du professionnel de santé habilité.",
          "Modules d'Intelligence Artificielle (Studio BI IA) : les analyses, graphiques, synthèses ou suggestions générés par l'IA sont fournis à titre indicatif pour le pilotage. Ils doivent toujours être vérifiés par un responsable compétent avant toute décision médicale, financière ou administrative.",
        ],
      },
      {
        id: 'availability',
        title: 'Article 7 — Disponibilité, Mode Hors-Ligne & Continuité',
        paragraphs: [
          "SmartHosto intègre un mécanisme de mise en cache local (architecture offline-first) permettant de préserver la réactivité de l'interface lors de micro-coupures réseau. Toutefois, la synchronisation temps réel multi-postes, les sauvegardes cloud et les modules connectés (WhatsApp, IA) nécessitent une connexion Internet active et stable fournie par l'Établissement.",
          "L'Éditeur s'efforce d'assurer une haute disponibilité de la plateforme mais ne saurait être tenu responsable des interruptions imputables aux fournisseurs d'accès Internet, aux pannes électriques locales, aux opérations de maintenance planifiées ou aux incidents d'infrastructure cloud tiers.",
        ],
      },
      {
        id: 'subscription',
        title: 'Article 8 — Durée, Abonnement, Suspension & Résiliation',
        bullets: [
          "Durée & Renouvellement : la licence est accordée pour la durée de l'abonnement souscrit par l'Établissement.",
          "Expiration ou Suspension : en cas d'expiration de licence, d'impayé prolongé ou de manquement grave à la sécurité, l'Éditeur peut restreindre ou suspendre l'accès à la plateforme après notification préalable à l'Administrateur.",
          "Réversibilité & Export : à la fin du contrat, l'Établissement dispose d'un droit d'exportation de ses données dans des formats standards (CSV/PDF/JSON) avant leur suppression sécurisée.",
        ],
      },
      {
        id: 'liability',
        title: 'Article 9 — Limitation de Responsabilité & Force Majeure',
        paragraphs: [
          "Dans toute la mesure permise par la loi applicable, le logiciel est fourni dans le cadre d'une obligation de moyens. L'Éditeur ne pourra être tenu responsable des dommages indirects, pertes d'exploitation, pertes de revenus, erreurs de saisie clinique ou facturation imputables aux utilisateurs, ni des dommages résultant d'une utilisation non conforme.",
          "La responsabilité totale cumulée de l'Éditeur au titre d'un sinistre prouvé ne saurait excéder le montant des redevances de licence effectivement perçues de l'Établissement au cours des douze (12) mois précédant le fait générateur. Aucune partie ne sera responsable en cas de force majeure.",
        ],
      },
      {
        id: 'governing-law',
        title: 'Article 10 — Modifications, Droit Applicable & Litiges',
        paragraphs: [
          "L'Éditeur peut mettre à jour le présent Contrat pour refléter l'évolution légale ou technique. Toute modification substantielle fera l'objet d'une nouvelle demande de validation lors du lancement de l'application.",
          "En cas de différend relatif à l'interprétation ou l'exécution des présentes, les parties s'engagent à rechercher une solution amiable préalable pendant trente (30) jours avant de saisir les juridictions compétentes du ressort du siège de l'Éditeur, sous réserve des dispositions d'ordre public applicables.",
        ],
      },
    ],
  },
  EN: {
    title: 'Software License Agreement (EULA) & Terms of Service',
    subtitle: 'SmartHosto — Hospital Information System (HIS)',
    versionLabel: `Version ${LEGAL_DOCS_VERSION}`,
    effectiveDate: LEGAL_EFFECTIVE_DATE_EN,
    intro:
      'This End-User License Agreement (EULA) and Terms of Service constitute a legally binding agreement between the Publisher of SmartHosto ("Publisher") and the healthcare facility, clinic, hospital, or authorized professional user ("Facility" or "User") installing, accessing, or using the SmartHosto application (Web, PWA, or Microsoft Store desktop app). By accepting this agreement, you acknowledge that you have read, understood, and agreed to all provisions below.',
    sections: [
      {
        id: 'scope',
        title: 'Article 1 — Purpose & Scope',
        paragraphs: [
          'SmartHosto is a professional Hospital Information System (HIS) covering patient intake, consultations, nursing care, emergency, laboratory, maternity, inpatient stays, pharmacy, billing/cashier, accounting, partner conventions, HR management, and executive analytics (AI BI Studio).',
          'Access to SmartHosto is strictly reserved for healthcare professionals, administrative staff, billing officers, and administrators duly authorized by a licensed healthcare facility.',
        ],
      },
      {
        id: 'license',
        title: 'Article 2 — Software License Grant',
        paragraphs: [
          'Subject to full compliance with this Agreement and payment of applicable subscription fees, the Publisher grants the Facility a personal, non-exclusive, non-transferable, non-sublicensable, and revocable license to use SmartHosto solely for its internal hospital operations.',
        ],
        bullets: [
          'Multi-Tenant Scope: Each license is tied to a unique facility identifier (hospital_id) and the modules expressly activated under the subscribed plan.',
          'User Seat Quota: The number of active staff accounts and enabled modules is governed by the Facility’s subscription tier.',
          'Automatic Updates: Security patches and platform enhancements deployed to the cloud infrastructure apply automatically to connected clients, including the Microsoft Store installed version.',
        ],
      },
      {
        id: 'restrictions',
        title: 'Article 3 — License Restrictions & Intellectual Property',
        paragraphs: [
          'The Publisher retains sole and exclusive intellectual property rights over SmartHosto, including its source code, architecture, algorithms, UI design, documentation, and trademarks. The Facility retains full ownership of all its clinical, operational, and financial data.',
        ],
        bullets: [
          'You may not copy, modify, decompile, disassemble, reverse engineer, or attempt to derive the source code of the software.',
          'You may not resell, rent, sublicense, or provide unauthorized third-party access, nor share individual staff credentials among multiple persons.',
          'Any attempt to bypass security controls, Role-Based Access Control (RBAC), or multi-tenant isolation constitutes a material breach resulting in immediate suspension.',
        ],
      },
      {
        id: 'publisher-obligations',
        title: 'Article 4 — Publisher’s Rights & Responsibilities',
        bullets: [
          'Platform Delivery & Maintenance: The Publisher uses commercially reasonable industry standards to maintain platform reliability, security, and continuous improvement.',
          'Technical Safeguards: Maintaining encrypted transport (HTTPS/TLS), PBKDF2 password hashing, and strict logical multi-tenant isolation.',
          'Technical Support: Providing assistance under the active subscription terms via contact@smarthosto.com.',
          'Right to Evolve: The Publisher may update features, UI workflows, or technical requirements to strengthen reliability and regulatory compliance.',
        ],
      },
      {
        id: 'client-obligations',
        title: 'Article 5 — Facility’s Rights & Responsibilities',
        bullets: [
          'Account & Access Governance: The Facility Administrator is solely responsible for provisioning user accounts, assigning RBAC roles, enforcing strong passwords, and promptly revoking access when staff depart.',
          'Referential Accuracy: The Facility is responsible for configuring and verifying its service tariffs, medical acts, partner discount rules, pharmacy inventory thresholds, and receipt headers.',
          'Regulatory Compliance: The Facility warrants that its use of SmartHosto complies with national healthcare laws, medical secrecy obligations, tax regulations, and data protection statutes.',
          'Workstation Security: The Facility must secure physical terminals, keep operating systems updated, and ensure staff log out on shared clinical workstations.',
        ],
      },
      {
        id: 'medical-disclaimer',
        title: 'Article 6 — Medical Non-Substitution & AI Assistant Disclaimer',
        highlight: {
          label: 'CRITICAL CLINICAL NOTICE',
          tone: 'warning',
          text: 'SmartHosto is an administrative, clinical-documentation, and management decision-support system. It is NOT an automated medical diagnostic device and does NOT substitute for qualified clinical judgment.',
        },
        bullets: [
          'Exclusive Clinical Responsibility: Every diagnosis, prescription, dosage, laboratory validation, and admission decision remains the sole responsibility of licensed healthcare professionals.',
          'AI Analytics (AI BI Studio): Charts, KPIs, and summaries produced by AI tools are provided for management insight only and must be reviewed by qualified personnel prior to any clinical, financial, or operational action.',
        ],
      },
      {
        id: 'availability',
        title: 'Article 7 — Availability, Offline-First Cache & Continuity',
        paragraphs: [
          'SmartHosto includes local caching (offline-first architecture) to preserve responsiveness during brief network interruptions. However, real-time multi-workstation sync, cloud backups, and connected features (WhatsApp, AI) require a stable Internet connection provided by the Facility.',
          'While the Publisher strives for high availability, the Publisher is not liable for downtime caused by local ISP outages, power failures, scheduled maintenance, or third-party cloud infrastructure disruptions.',
        ],
      },
      {
        id: 'subscription',
        title: 'Article 8 — Term, Subscription, Suspension & Termination',
        bullets: [
          'Term & Renewal: The license remains active for the duration of the Facility’s paid subscription term.',
          'Expiration or Suspension: Upon license expiration, prolonged non-payment, or severe security breach, the Publisher may restrict or suspend access following notice to the Facility Administrator.',
          'Data Portability: Upon contract termination, the Facility retains the right to export its data in standard formats (CSV/PDF/JSON) prior to secure deletion.',
        ],
      },
      {
        id: 'liability',
        title: 'Article 9 — Limitation of Liability & Force Majeure',
        paragraphs: [
          'To the maximum extent permitted by applicable law, the software is provided under an obligation of means. The Publisher shall not be liable for indirect or consequential damages, lost revenue, clinical or billing data-entry errors by users, or misuse of the software.',
          'The Publisher’s aggregate liability for any proven direct claim shall not exceed the license fees actually paid by the Facility during the twelve (12) months preceding the event giving rise to liability. Neither party is liable for force majeure events.',
        ],
      },
      {
        id: 'governing-law',
        title: 'Article 10 — Amendments, Governing Law & Dispute Resolution',
        paragraphs: [
          'The Publisher may update this Agreement to reflect legal or technical changes. Material updates will require renewed acceptance upon launching the application.',
          'In the event of a dispute, both parties agree to seek an amicable settlement for thirty (30) days before submitting the matter to the competent courts at the Publisher’s registered jurisdiction, subject to mandatory local law.',
        ],
      },
    ],
  },
};

export const PRIVACY_POLICY: Record<LegalLang, LegalDocument> = {
  FR: {
    title: 'Politique de Confidentialité & Protection des Données de Santé',
    subtitle: 'Droits et responsabilités réciproques — SmartHosto SIH',
    versionLabel: `Version ${LEGAL_DOCS_VERSION}`,
    effectiveDate: LEGAL_EFFECTIVE_DATE_FR,
    intro:
      "La protection des données à caractère personnel et des données de santé à caractère sensible est au cœur de l'architecture de SmartHosto. La présente Politique de Confidentialité définit de manière transparente la répartition des rôles, les droits et les responsabilités respectifs de l'Éditeur (SmartHosto) et de l'Établissement de santé utilisateur, ainsi que les garanties offertes aux patients et au personnel.",
    sections: [
      {
        id: 'roles',
        title: 'Article 1 — Répartition des Rôles : Responsable de Traitement vs Sous-Traitant',
        highlight: {
          label: 'PRINCIPES DE RESPONSABILITÉ PARTAGÉE',
          tone: 'info',
          text: "L'Établissement de santé demeure l'unique Responsable de Traitement des dossiers patients et données du personnel. SmartHosto agit strictement en qualité de Sous-Traitant technique sur instruction exclusive de l'Établissement.",
        },
        paragraphs: [
          "L'Établissement détermine les finalités et les moyens des traitements médicaux et administratifs effectués au sein de sa structure. SmartHosto s'interdit d'utiliser, d'exploiter ou de divulguer les données hébergées pour son propre compte ou à des fins commerciales.",
        ],
      },
      {
        id: 'data-categories',
        title: 'Article 2 — Catégories de Données Traitées',
        bullets: [
          "Données Patients (Administratives & Santé) : identité, coordonnées, antécédents, constantes vitales, consultations, diagnostics, ordonnances, résultats de laboratoire, suivis de maternité, hospitalisations, passages aux urgences, conventions partenaires/assurances et facturation.",
          "Données du Personnel Utilisateur : nom, prénom, identifiant professionnel, rôle attribué (RBAC), adresse e-mail professionnelle, empreinte cryptographique du mot de passe (PBKDF2) et journaux d'actions (audit trail).",
          "Données Techniques : journaux de sécurité, horodatages de synchronisation et diagnostics d'erreurs nécessaires à la stabilité du service. SmartHosto n'intègre aucun traceur publicitaire ni régie marketing.",
        ],
      },
      {
        id: 'purposes',
        title: 'Article 3 — Finalités du Traitement & Interdiction de Monétisation',
        paragraphs: [
          "Les données sont traitées exclusivement pour assurer la prise en charge médicale, la continuité des soins, la gestion pharmaceutique, la facturation, la réconciliation des créances partenaires, le pilotage interne de l'établissement et le respect des obligations légales d'archivage.",
          "SmartHosto garantit formellement qu'aucune donnée médicale, patient ou financière n'est jamais vendue, louée, échangée ou cédée à des tiers à des fins publicitaires, de courtage de données ou de profilage commercial.",
        ],
      },
      {
        id: 'publisher-privacy',
        title: 'Article 4 — Responsabilités & Engagements de l’Éditeur (SmartHosto)',
        bullets: [
          "Cloisonnement Multi-Tenant Strict : chaque enregistrement clinique, financier ou partenaire est isolé logiquement par identifiant d'établissement (hospital_id), empêchant tout accès transversal entre structures.",
          "Chiffrement & Authentification : toutes les communications client-serveur sont chiffrées via HTTPS/TLS ; les données cloud sont protégées au repos sur l'infrastructure Google Cloud / Firebase ; les mots de passe sont hachés via PBKDF2-SHA512.",
          "Confidentialité du Support : les équipes techniques de l'Éditeur sont soumises à une obligation stricte de confidentialité et n'accèdent jamais aux dossiers patients sans demande explicite et documentée de l'Administrateur de l'Établissement.",
          "Notification d'Incident : en cas de violation avérée de sécurité affectant les données de l'Établissement, l'Éditeur s'engage à notifier l'Administrateur dans les meilleurs délais (au plus tard sous 72 heures après confirmation) avec les mesures correctives engagées.",
        ],
      },
      {
        id: 'facility-privacy',
        title: 'Article 5 — Droits & Responsabilités de l’Établissement de Santé',
        bullets: [
          "Propriété & Contrôle Intégral (Droits) : l'Établissement conserve un droit permanent d'accès, de rectification, d'exportation (CSV, PDF, JSON) et de demande de suppression de l'ensemble de ses données.",
          "Information & Consentement Patient (Responsabilité) : il appartient à l'Établissement d'informer ses patients du traitement informatisé de leur dossier médical et de recueillir tout consentement requis par la loi locale.",
          "Secret Médical & Gestion des Accès (Responsabilité) : l'Établissement s'engage à appliquer le principe du moindre privilège (chaque agent n'accède qu'aux modules de sa fonction) et à désactiver immédiatement le compte de tout collaborateur quittant la structure.",
          "Intégrations Externes : lorsque l'Établissement active des connecteurs optionnels (tels que WhatsApp Business), il demeure responsable de la licéité des messages envoyés aux patients.",
        ],
      },
      {
        id: 'ai-subprocessors',
        title: 'Article 6 — Traitement IA (Studio BI), WhatsApp & Sous-Traitants Techniques',
        bullets: [
          "Infrastructure Cloud & Base de Données : hébergement applicatif et synchronisation temps réel via Google Cloud / Firebase (Firestore & Hosting), bénéficiant de certifications de sécurité internationales (ISO 27001, SOC 2).",
          "Assistant Studio BI IA (Optionnel) : lorsque l'Administrateur interroge l'assistant analytique, seules les métriques opérationnelles agrégées et le contexte de l'établissement actif sont transmis au moteur d'IA (API Gemini) pour générer les tableaux et graphiques. Ces données ne sont pas vendues ni utilisées pour du ciblage publicitaire.",
          "Messagerie WhatsApp Business (Optionnelle) : utilisée uniquement si configurée par l'Établissement pour les confirmations de rendez-vous ou rappels administratifs. L'Établissement s'engage à ne pas transmettre de diagnostics médicaux sensibles via messagerie non chiffrée de bout en bout lorsque la réglementation l'interdit.",
        ],
      },
      {
        id: 'patient-rights',
        title: 'Article 7 — Droits des Patients et des Personnes Concernées',
        paragraphs: [
          "Conformément aux principes internationaux de protection des données personnelles et de santé, chaque patient et chaque membre du personnel dispose des droits suivants, exercés auprès de l'Établissement de santé :",
        ],
        bullets: [
          "Droit d'accès et d'obtention d'une copie intelligible de son dossier médical et administratif.",
          "Droit de rectification des informations inexactes ou incomplètes.",
          "Droit à la portabilité des données dans un format structuré.",
          "Droit d'opposition ou de limitation du traitement, dans les limites imposées par les obligations légales de conservation du dossier médical et de facturation.",
        ],
      },
      {
        id: 'retention',
        title: 'Article 8 — Durée de Conservation & Suppression Sécurisée',
        paragraphs: [
          "Les dossiers médicaux et pièces comptables sont conservés pendant la durée d'activité du contrat et conformément aux délais légaux d'archivage sanitaire et fiscal applicables à l'Établissement.",
          "En cas de résiliation du contrat, les données restent exportables pendant une période transitoire convenue (par défaut 30 jours), à l'issue de laquelle l'Éditeur procède à la suppression irréversible ou à l'anonymisation sécurisée des copies hébergées, sauf obligation légale contraire.",
        ],
      },
      {
        id: 'local-storage',
        title: 'Article 9 — Cache Local Hors-Ligne & Sécurité du Terminal',
        paragraphs: [
          "Pour garantir un fonctionnement fluide et instantané (0ms) dans les environnements hospitaliers à connectivité variable, SmartHosto utilise le stockage local du navigateur/application (localStorage et cache Firestore IndexedDB).",
          "Chaque utilisateur est responsable de verrouiller son poste et de cliquer sur « Déconnexion » à la fin de son service, ce qui purge immédiatement la session locale active.",
        ],
      },
      {
        id: 'contact',
        title: 'Article 10 — Contact & Exercice des Droits',
        highlight: {
          label: 'CONTACT CONFIDENTIALITÉ & SÉCURITÉ',
          tone: 'emerald',
          text: "Pour toute question relative à la présente politique, à un audit de sécurité ou à une demande d'assistance sur les données personnelles : contact@smarthosto.com.",
        },
        paragraphs: [
          "Toute demande émanant d'un administrateur d'établissement reçoit un accusé de réception et une réponse circonstanciée dans les meilleurs délais ouvrés. Les patients doivent adresser leurs demandes directement à la direction de leur établissement de soins.",
        ],
      },
    ],
  },
  EN: {
    title: 'Privacy Policy & Health Data Protection',
    subtitle: 'Mutual Rights & Responsibilities — SmartHosto HIS',
    versionLabel: `Version ${LEGAL_DOCS_VERSION}`,
    effectiveDate: LEGAL_EFFECTIVE_DATE_EN,
    intro:
      'Safeguarding personal data and sensitive health information is foundational to SmartHosto’s architecture. This Privacy Policy transparently defines the respective roles, rights, and responsibilities of both the Publisher (SmartHosto) and the Healthcare Facility, alongside the protections guaranteed to patients and staff.',
    sections: [
      {
        id: 'roles',
        title: 'Article 1 — Role Allocation: Data Controller vs. Data Processor',
        highlight: {
          label: 'SHARED RESPONSIBILITY MODEL',
          tone: 'info',
          text: 'The Healthcare Facility remains the sole Data Controller of patient records and staff data. SmartHosto acts strictly as a technical Data Processor operating exclusively on the Facility’s instructions.',
        },
        paragraphs: [
          'The Facility determines the purposes and legal basis of all medical and administrative processing within its organization. SmartHosto is strictly prohibited from exploiting or disclosing hosted data for its own independent or commercial purposes.',
        ],
      },
      {
        id: 'data-categories',
        title: 'Article 2 — Categories of Data Processed',
        bullets: [
          'Patient Data (Administrative & Clinical): identity, contact details, medical history, vitals, consultations, diagnoses, prescriptions, laboratory results, maternity records, inpatient stays, emergency visits, partner/insurance coverage, and billing.',
          'Staff Account Data: full name, username, assigned RBAC role, work email, cryptographic password hash (PBKDF2), and security audit logs.',
          'Technical Telemetry: security logs, sync timestamps, and error diagnostics required to maintain service reliability. SmartHosto contains zero advertising trackers or marketing pixels.',
        ],
      },
      {
        id: 'purposes',
        title: 'Article 3 — Processing Purposes & Strict No-Monetization Pledge',
        paragraphs: [
          'Data is processed exclusively to support clinical care delivery, continuity of care, pharmacy inventory control, patient billing, partner receivables reconciliation, internal hospital analytics, and statutory medical archiving.',
          'SmartHosto formally guarantees that no medical, patient, or financial data is ever sold, rented, traded, or shared with third parties for advertising, data brokerage, or commercial profiling.',
        ],
      },
      {
        id: 'publisher-privacy',
        title: 'Article 4 — Publisher’s Privacy Responsibilities & Commitments',
        bullets: [
          'Strict Multi-Tenant Isolation: Every clinical, billing, and partner record is logically scoped by facility identifier (hospital_id), preventing cross-tenant access.',
          'Encryption & Authentication: All client-server communications are encrypted via HTTPS/TLS; cloud data is encrypted at rest on Google Cloud / Firebase infrastructure; user passwords are protected with PBKDF2-SHA512 hashing.',
          'Support Confidentiality: Publisher engineering personnel are bound by strict confidentiality obligations and never access patient records without explicit, documented authorization from the Facility Administrator.',
          'Breach Notification: In the event of a confirmed security breach affecting Facility data, the Publisher will notify the Facility Administrator without undue delay (and within 72 hours of confirmation) together with remediation measures.',
        ],
      },
      {
        id: 'facility-privacy',
        title: 'Article 5 — Healthcare Facility’s Privacy Rights & Responsibilities',
        bullets: [
          'Full Ownership & Control (Rights): The Facility retains permanent rights to access, rectify, export (CSV, PDF, JSON), and request deletion of all tenant data.',
          'Patient Notice & Consent (Responsibility): The Facility is responsible for informing patients about digital health record processing and obtaining any consents required under local law.',
          'Medical Secrecy & Access Hygiene (Responsibility): The Facility must enforce least-privilege RBAC roles and immediately deactivate accounts of departing staff members.',
          'Optional External Connectors: Where the Facility enables optional integrations (such as WhatsApp Business), it remains responsible for the lawfulness of messages sent to patients.',
        ],
      },
      {
        id: 'ai-subprocessors',
        title: 'Article 6 — AI Analytics (BI Studio), WhatsApp & Sub-Processors',
        bullets: [
          'Cloud Infrastructure & Database: Application hosting and real-time sync run on Google Cloud / Firebase (Firestore & Hosting), certified to international security standards (ISO 27001, SOC 2).',
          'AI BI Studio Assistant (Optional): When an Administrator queries the BI assistant, only scoped operational metrics and active facility summaries are sent to the AI engine (Gemini API) to render dashboards and charts. Such data is never sold or used for ad targeting.',
          'WhatsApp Business Messaging (Optional): Used solely when configured by the Facility for appointment confirmations or administrative reminders. The Facility must refrain from sending sensitive clinical diagnoses over channels restricted by local health-privacy regulations.',
        ],
      },
      {
        id: 'patient-rights',
        title: 'Article 7 — Patient & Data Subject Rights',
        paragraphs: [
          'In accordance with international personal and health data protection principles, every patient and staff member holds the following rights, exercisable through the Healthcare Facility:',
        ],
        bullets: [
          'Right of access and receipt of an intelligible copy of their medical and administrative record.',
          'Right to rectification of inaccurate or incomplete personal data.',
          'Right to data portability in a structured, commonly used format.',
          'Right to object or request restriction of processing, subject to statutory medical record retention and billing archive obligations.',
        ],
      },
      {
        id: 'retention',
        title: 'Article 8 — Data Retention & Secure Deletion',
        paragraphs: [
          'Medical records and accounting documents are retained throughout the active contract period in alignment with statutory healthcare and fiscal retention rules applicable to the Facility.',
          'Upon contract termination, data remains available for export during an agreed transition window (default 30 days), after which the Publisher performs irreversible erasure or secure anonymization of hosted copies unless retention is required by law.',
        ],
      },
      {
        id: 'local-storage',
        title: 'Article 9 — Offline-First Local Cache & Device Security',
        paragraphs: [
          'To ensure instant 0ms responsiveness in hospital networks with variable connectivity, SmartHosto uses local application storage (localStorage and Firestore IndexedDB cache).',
          'Each user is responsible for locking their workstation and clicking "Sign Out" at the end of their shift, which immediately clears the active local session.',
        ],
      },
      {
        id: 'contact',
        title: 'Article 10 — Privacy Contact & Requests',
        highlight: {
          label: 'PRIVACY & SECURITY CONTACT',
          tone: 'emerald',
          text: 'For any questions regarding this policy, security reviews, or personal data assistance, please contact: contact@smarthosto.com.',
        },
        paragraphs: [
          'Requests from Facility Administrators receive prompt acknowledgment and a detailed response within standard business hours. Patients should direct record requests to the administration of their healthcare facility.',
        ],
      },
    ],
  },
};
