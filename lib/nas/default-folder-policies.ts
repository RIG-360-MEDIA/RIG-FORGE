/**
 * Default NAS folder policies for Trijya (gap A4, decision D-8: admin folder
 * policies, recorded in docs/DECISIONS.md).
 *
 * Chosen from a read-only listing of the NAS (two folder levels, names only,
 * 9 Dec 2026). Restricted to admins: personal folders, accounts and tax, ID
 * scans and registry deeds, other businesses' papers, raw drive backups,
 * resumes and hiring. Project, standards, library and software folders stay
 * open to everyone in the company, as before.
 *
 * Personal folders under WD /Users: each person sees their own, admins see
 * all. Folders with no Forge account behind them are admins only. A person's
 * folder created later is visible to the other mapped people until an admin
 * adds a policy for it (Knowledge > Folder access).
 *
 * The seed (scripts/ops/seed-folder-policies.ts) only adds what is missing and
 * never overwrites an admin's later edit to the same folder.
 */
import type { FolderPolicy } from './folder-policy'

export const ADMIN_ROLES = ['SUPER_ADMIN', 'ADMIN'] as const

export type DefaultPolicy = Omit<FolderPolicy, 'id' | 'isActive'> & { note: string }

const admins = (server: string, pathPrefix: string, note: string): DefaultPolicy => ({
  server,
  pathPrefix,
  allowRoles: [...ADMIN_ROLES],
  allowUserIds: [],
  denyRoles: [],
  denyUserIds: [],
  note,
})

/** WD /Users/<folder> -> the Forge user (organisation trijya) who owns it. */
export const TRIJYA_PERSONAL_FOLDERS: Readonly<Record<string, string>> = {
  archana: 'cmr57v6n3000612ayf8dkr74v', // Ar. Archana Singh
  GANA: 'cmr57v6o5000712ayaq889k7v', // Ganapati
  HARSH: 'cmr57v6l5000412ayhx2423mc', // Harsh Sharma
  LALIT: 'cmr57v6m2000512ay641gvuj0', // Lalit Kumar
  MUMRAJ: 'cmr57v6j8000212ay986p74c1', // Mumraj Singh
  PRATIKSHA: 'cmr57v6p4000812ayax89vx1i', // Pratiksha
  SAHIL: 'cmr57v6k5000312ay52bsdor5', // Sahil Verma
}

/** WD /Users folders with no Forge account behind them (9 Dec 2026). */
const UNMAPPED_PERSONAL = [
  'ADITYA', 'Admin', 'Hardik Kathuria', 'khushi', "Nischhal's space", 'shruti', 'shubham', 'SURAJ', 'VIPIN',
]

function personalFolders(): DefaultPolicy[] {
  const owners = Object.values(TRIJYA_PERSONAL_FOLDERS)
  const parent: DefaultPolicy = {
    server: 'WD',
    pathPrefix: '/Users',
    allowRoles: [...ADMIN_ROLES],
    allowUserIds: owners,
    denyRoles: [],
    denyUserIds: [],
    note: 'Personal folders: each person sees only their own; admins see all.',
  }
  const mine = Object.entries(TRIJYA_PERSONAL_FOLDERS).map(([folder, userId]): DefaultPolicy => ({
    ...parent,
    pathPrefix: `/Users/${folder}`,
    allowUserIds: [userId],
    note: 'Personal folder: its owner and admins.',
  }))
  const unmapped = UNMAPPED_PERSONAL.map((f) => admins('WD', `/Users/${f}`, 'Personal folder with no Forge account: admins only.'))
  return [parent, ...mine, ...unmapped]
}

const ACCOUNTS = 'Accounts, tax, bills or company papers: admins only.'
const PERSONAL = 'Personal papers: admins only.'
const IDS = 'Scans and deeds that may hold ID or property papers: admins only.'
const OTHER_BUSINESS = 'Papers of another business or association: admins only.'
const BACKUP = 'Raw drive backup (may hold anything): admins only.'

export function trijyaDefaultPolicies(): DefaultPolicy[] {
  return [
    ...personalFolders(),
    admins('WD', '/Anjana', PERSONAL),
    admins('WD', '/Miscellaneous', 'Resumes, hiring and partnership papers: admins only.'),
    admins('WD', '/Himalayan FLyers', OTHER_BUSINESS),
    admins('WD', '/CONFERENCE-PC-BACKUP', BACKUP),
    admins('WD', '/TRIJYA 3 BACKUP', BACKUP),
    admins('WD', '/01 ARCHITECTURE/Form 16A', ACCOUNTS),
    admins('WD', '/utility data/Aditya BIRLA Insurance', PERSONAL),

    admins('Seagate', '/Avira Antivirus Pro 2017 + license', 'Software licence keys: admins only.'),

    admins('Seagate Download', '/A', ACCOUNTS),
    admins('Seagate Download', '/Backup folder', BACKUP),
    admins('Seagate Download', '/CF', ACCOUNTS),
    admins('Seagate Download', '/DBAA', OTHER_BUSINESS),
    admins('Seagate Download', '/DUBAI PHOTOS', PERSONAL),
    admins('Seagate Download', '/HASA', OTHER_BUSINESS),
    admins('Seagate Download', '/Himalayan Flyers', OTHER_BUSINESS),
    admins('Seagate Download', '/Laptop Vinay Data', PERSONAL),
    admins('Seagate Download', '/Rapid Wall Projects/RESIGNATION', 'HR papers: admins only.'),
    admins('Seagate Download', '/skymax lounge', OTHER_BUSINESS),
    admins('Seagate Download', '/trip', PERSONAL),
    admins('Seagate Download', '/Trijya Offers', ACCOUNTS),
    admins('Seagate Download', '/Trijya Realty NEW REVISED MAP', ACCOUNTS),
    admins('Seagate Download', '/utility data/anjana data', PERSONAL),
    admins('Seagate Download', '/utility data/Architect sign', 'Signature scans: admins only.'),
    admins('Seagate Download', '/VINAY SIR DOC', PERSONAL),

    admins('Seagate Scan', '/.tb', IDS),
    admins('Seagate Scan', '/gulshan ji', IDS),
    admins('Seagate Scan', '/VIJANBEER SINGH', IDS),
    admins('Seagate 1scan', '/.tb', IDS),
    admins('Seagate 1scan', '/ARCHIVE', IDS),
    admins('WD Scans', '/OLD', IDS),
    admins('WD Scans', '/REGISTRIES', IDS),
  ]
}

/** Same folder on the same NAS (the database's unique key). */
export function policyKey(p: { server: string | null; pathPrefix: string }): string {
  return `${(p.server ?? '').toLowerCase()}|${p.pathPrefix.toLowerCase()}`
}

/** The defaults not yet present (by folder); existing rows are left alone. */
export function missingDefaults(
  existing: ReadonlyArray<{ server: string | null; pathPrefix: string }>,
  defaults: readonly DefaultPolicy[],
): DefaultPolicy[] {
  const have = new Set(existing.map(policyKey))
  return defaults.filter((d) => !have.has(policyKey(d)))
}
