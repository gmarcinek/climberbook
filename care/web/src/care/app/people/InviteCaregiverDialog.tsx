import { useAppContext } from '@app/AppContext';
import photoStyles from '@components/CarePhotos/carePhotos.module.scss';
import { Check, Mail, Search, UserPlus, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import styles from './people.module.scss';

type PlatformUser = { id: string; displayName: string; email?: string | null };

type Relationship = {
  id: string;
  status: 'pending' | 'accepted';
  requester: PlatformUser;
  recipient: PlatformUser;
  accessGrants: Array<{
    app: string;
    level: 'none' | 'notifications' | 'read';
    owner: PlatformUser;
  }>;
};

async function getJson<T>(response: Response): Promise<T> {
  const data = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(data.error || 'Operacja nie powiodła się.');
  return data;
}

type Props = {
  linkedUserIds: string[];
  onAddCaregiver: (user: PlatformUser) => Promise<void>;
  onClose: () => void;
};

// Invites a platform user (friend request), shares the care calendar with
// accepted friends and turns them into caregivers; people without an account
// are invited by e-mail (the app opens to that address + a friend request).
export function InviteCaregiverDialog({ linkedUserIds, onAddCaregiver, onClose }: Props) {
  const { user, language } = useAppContext();
  const isEnglish = language === 'en';
  const [relationships, setRelationships] = useState<Relationship[]>([]);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PlatformUser[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [email, setEmail] = useState('');
  const [emailInvite, setEmailInvite] = useState<{
    email: string;
    status: 'invited' | 'existing';
    hasSignedIn: boolean;
  } | null>(null);
  const [isInviting, setIsInviting] = useState(false);
  const [isLinkCopied, setIsLinkCopied] = useState(false);
  const [error, setError] = useState('');
  const loginUrl = `${window.location.origin}/login`;

  const loadRelationships = async () => {
    const data = await getJson<{ relationships: Relationship[] }>(
      await fetch('/api/platform/friends', { cache: 'no-store' })
    );
    setRelationships(data.relationships);
  };

  const run = async (action: () => Promise<unknown>) => {
    setError('');
    try {
      await action();
    } catch (actionError) {
      setError(
        actionError instanceof Error
          ? actionError.message
          : isEnglish
            ? 'The operation failed.'
            : 'Operacja nie powiodła się.'
      );
    }
  };

  useEffect(() => {
    void run(loadRelationships);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const value = query.trim();
    if (value.length < 2) {
      setResults([]);
      return;
    }
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      setIsSearching(true);
      fetch(`/api/platform/friends/users?q=${encodeURIComponent(value)}`, {
        signal: controller.signal,
      })
        .then((response) => getJson<{ users: PlatformUser[] }>(response))
        .then((data) => setResults(data.users))
        .catch((searchError) => {
          if (searchError instanceof DOMException && searchError.name === 'AbortError') return;
          setError(isEnglish ? 'Search failed.' : 'Wyszukiwanie nie powiodło się.');
        })
        .finally(() => {
          if (!controller.signal.aborted) setIsSearching(false);
        });
    }, 300);
    return () => {
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [isEnglish, query]);

  const personIn = (relationship: Relationship) =>
    relationship.requester.id === user.id ? relationship.recipient : relationship.requester;
  const relationshipWith = (userId: string) =>
    relationships.find((relationship) => personIn(relationship).id === userId);
  const sharesCalendar = (relationship: Relationship) =>
    relationship.accessGrants.some(
      (grant) =>
        grant.app === 'alternating-care' && grant.owner.id === user.id && grant.level === 'read'
    );

  const invite = (recipientId: string) =>
    run(async () => {
      await getJson(
        await fetch('/api/platform/friends', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ recipientId }),
        })
      );
      setQuery('');
      await loadRelationships();
    });

  const inviteByEmail = () =>
    run(async () => {
      setIsInviting(true);
      setIsLinkCopied(false);
      try {
        const data = await getJson<{
          status: 'invited' | 'existing';
          hasSignedIn: boolean;
          user: PlatformUser;
        }>(
          await fetch('/api/platform/invitations', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ email }),
          })
        );
        setEmailInvite({
          email: data.user.email ?? email.trim(),
          status: data.status,
          hasSignedIn: data.hasSignedIn,
        });
        setEmail('');
        await loadRelationships();
      } finally {
        setIsInviting(false);
      }
    });

  const copyLoginLink = () =>
    run(async () => {
      await navigator.clipboard.writeText(loginUrl);
      setIsLinkCopied(true);
    });

  const patch = (relationshipId: string, body: Record<string, unknown>) =>
    run(async () => {
      await getJson(
        await fetch(`/api/platform/friends/${relationshipId}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
      );
      await loadRelationships();
    });

  const outgoing = relationships.filter(
    (relationship) => relationship.status === 'pending' && relationship.requester.id === user.id
  );
  const friends = relationships.filter((relationship) => relationship.status === 'accepted');

  return createPortal(
    <div className={photoStyles.backdrop} role='presentation' onMouseDown={onClose}>
      <section
        className={photoStyles.dialog}
        role='dialog'
        aria-modal='true'
        aria-labelledby='invite-caregiver-title'
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className={photoStyles.dialogHeader}>
          <span className={photoStyles.dialogIcon}>
            <UserPlus size={20} aria-hidden />
          </span>
          <div>
            <small>{isEnglish ? 'Caregivers' : 'Opiekunowie'}</small>
            <h3 id='invite-caregiver-title'>
              {isEnglish ? 'Invite a caregiver' : 'Zaproś opiekuna'}
            </h3>
          </div>
          <button type='button' onClick={onClose} aria-label={isEnglish ? 'Close' : 'Zamknij'}>
            <X size={18} aria-hidden />
          </button>
        </header>

        <div className={styles.invite}>
          <p className={styles.inviteHint}>
            {isEnglish
              ? 'Invite a platform user. Once they accept, share the care calendar and add them as a caregiver.'
              : 'Zaproś osobę z platformy. Gdy przyjmie zaproszenie, udostępnij jej kalendarz opieki i dodaj ją jako opiekuna.'}
          </p>

          <label className={styles.inviteSearch}>
            <Search size={16} aria-hidden />
            <input
              type='search'
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={isEnglish ? 'Name or e-mail…' : 'Imię, nazwisko lub e-mail…'}
              aria-label={isEnglish ? 'Search platform users' : 'Szukaj użytkowników platformy'}
            />
          </label>

          {query.trim().length >= 2 && (
            <ul className={styles.inviteList}>
              {isSearching && <li className={styles.inviteEmpty}>{isEnglish ? 'Searching…' : 'Wyszukiwanie…'}</li>}
              {!isSearching && results.length === 0 && (
                <li className={styles.inviteEmpty}>{isEnglish ? 'No results' : 'Brak wyników'}</li>
              )}
              {results.map((result) => {
                const existing = relationshipWith(result.id);
                return (
                  <li key={result.id}>
                    <span>
                      <strong>{result.displayName}</strong>
                      {result.email && <small>{result.email}</small>}
                    </span>
                    {existing ? (
                      <em>
                        {existing.status === 'accepted'
                          ? isEnglish ? 'Friend' : 'Znajomy'
                          : isEnglish ? 'Invited' : 'Zaproszono'}
                      </em>
                    ) : (
                      <button type='button' onClick={() => void invite(result.id)}>
                        <UserPlus size={14} aria-hidden />
                        {isEnglish ? 'Invite' : 'Zaproś'}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {outgoing.length > 0 && (
            <section className={styles.inviteGroup}>
              <h4>{isEnglish ? 'Waiting for acceptance' : 'Czekają na akceptację'}</h4>
              <ul className={styles.inviteList}>
                {outgoing.map((relationship) => (
                  <li key={relationship.id}>
                    <span>
                      <strong>{relationship.recipient.displayName}</strong>
                      <small>{isEnglish ? 'Invitation sent' : 'Zaproszenie wysłane'}</small>
                    </span>
                    <button
                      type='button'
                      className={styles.inviteGhost}
                      onClick={() => void patch(relationship.id, { action: 'remove' })}
                    >
                      {isEnglish ? 'Cancel' : 'Anuluj'}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {friends.length > 0 && (
            <section className={styles.inviteGroup}>
              <h4>{isEnglish ? 'Your platform friends' : 'Twoi znajomi z platformy'}</h4>
              <ul className={styles.inviteList}>
                {friends.map((relationship) => {
                  const person = personIn(relationship);
                  const shared = sharesCalendar(relationship);
                  const isCaregiver = linkedUserIds.includes(person.id);
                  return (
                    <li key={relationship.id}>
                      <span>
                        <strong>{person.displayName}</strong>
                        <small>
                          {shared
                            ? isEnglish ? 'Sees the care calendar' : 'Widzi kalendarz opieki'
                            : isEnglish ? 'Calendar not shared' : 'Kalendarz nieudostępniony'}
                        </small>
                      </span>
                      <div className={styles.inviteActions}>
                        <button
                          type='button'
                          className={styles.inviteGhost}
                          aria-pressed={shared}
                          onClick={() =>
                            void patch(relationship.id, {
                              action: 'set-app-access',
                              app: 'alternating-care',
                              enabled: !shared,
                              level: shared ? 'none' : 'read',
                            })
                          }
                        >
                          {shared
                            ? isEnglish ? 'Stop sharing' : 'Cofnij dostęp'
                            : isEnglish ? 'Share calendar' : 'Udostępnij kalendarz'}
                        </button>
                        {isCaregiver ? (
                          <em>
                            <Check size={13} aria-hidden /> {isEnglish ? 'Caregiver' : 'Opiekun'}
                          </em>
                        ) : (
                          <button type='button' onClick={() => void run(() => onAddCaregiver(person))}>
                            <UserPlus size={14} aria-hidden />
                            {isEnglish ? 'Add as caregiver' : 'Dodaj jako opiekuna'}
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          <section className={styles.inviteGroup}>
            <h4>{isEnglish ? 'Not on the platform yet?' : 'Nie ma jeszcze konta?'}</h4>
            <p className={styles.inviteHint}>
              {isEnglish
                ? 'Invite by e-mail: the person signs in with a code sent to that address or with Google and lands in your friends.'
                : 'Zaproś e-mailem: osoba zaloguje się kodem wysłanym na ten adres albo przez Google i od razu trafi do Twoich znajomych.'}
            </p>
            <form
              className={styles.inviteEmail}
              onSubmit={(event) => {
                event.preventDefault();
                void inviteByEmail();
              }}
            >
              <input
                type='email'
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder='adres@email.pl'
                aria-label={isEnglish ? 'E-mail address' : 'Adres e-mail'}
              />
              <button type='submit' disabled={!email.includes('@') || isInviting}>
                <Mail size={14} aria-hidden />
                {isEnglish ? 'Invite' : 'Zaproś'}
              </button>
            </form>
            {emailInvite && (
              <div className={styles.inviteHint} role='status'>
                <p>
                  {emailInvite.hasSignedIn
                    ? isEnglish
                      ? `${emailInvite.email} already uses the app — a friend request was sent.`
                      : `${emailInvite.email} korzysta już z aplikacji — wysłano zaproszenie do znajomych.`
                    : isEnglish
                      ? `${emailInvite.email} can now sign in. Send them this link (no e-mail is sent automatically):`
                      : `${emailInvite.email} może się już zalogować. Wyślij tej osobie link (aplikacja nie wysyła maila sama):`}
                </p>
                {!emailInvite.hasSignedIn && (
                  <div className={styles.inviteActions}>
                    <code>{loginUrl}</code>
                    <button type='button' className={styles.inviteGhost} onClick={() => void copyLoginLink()}>
                      {isLinkCopied
                        ? isEnglish ? 'Copied' : 'Skopiowano'
                        : isEnglish ? 'Copy link' : 'Kopiuj link'}
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>

          {error && (
            <p className={styles.inviteError} role='alert'>
              {error}
            </p>
          )}
        </div>
      </section>
    </div>,
    document.body
  );
}
