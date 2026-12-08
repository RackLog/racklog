import { link } from '../route'
import { useAccount } from '../session'
import { Avatar, Menu } from '../ui'

/** The user's avatar; opens a menu with the account page and signing out. */
export function AccountMenu() {
  const { me, signOut } = useAccount()
  const { user } = me
  const count = me.organizations.length

  return (
    <Menu
      label="Konto"
      align="end"
      header={
        <div className="account-header">
          <Avatar name={user.name} decorative />
          <div className="account-header-text">
            <strong>{user.name}</strong>
            <span>{user.email}</span>
          </div>
        </div>
      }
      items={[
        {
          key: 'account',
          label: 'Mein Konto',
          icon: 'person',
          href: link('/konto'),
        },
        {
          key: 'orgs',
          label: 'Alle Organisationen',
          supporting:
            count === 0 ? 'Noch keine' : count === 1 ? '1 Organisation' : `${count} Organisationen`,
          icon: 'apartment',
          href: link('/organisationen'),
        },
        ...(me.admin_level !== ''
          ? [
              {
                key: 'admin',
                label: 'Instanzverwaltung',
                icon: 'shield' as const,
                href: link('/admin'),
              },
            ]
          : []),
        ...(me.has_imprint
          ? [{ key: 'imprint', label: 'Impressum', icon: 'info' as const, href: link('/impressum') }]
          : []),
        'divider',
        { key: 'logout', label: 'Abmelden', icon: 'logout', onSelect: signOut },
      ]}
      trigger={(props) => (
        <button
          type="button"
          className="account-button"
          aria-label={`Konto von ${user.name}`}
          title={user.name}
          {...props}
        >
          <Avatar name={user.name} size="md" decorative />
        </button>
      )}
    />
  )
}
