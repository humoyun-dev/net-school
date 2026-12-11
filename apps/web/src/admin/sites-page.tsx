import { roomSchema, roomTeacherSchema, userSchema } from '@netschool/contracts';
import { useState } from 'react';
import { z } from 'zod';
import { useApi } from '../api/api-context.tsx';
import { RequireRole } from '../auth/require-role.tsx';
import { useErrorText, useT } from '../i18n/i18n.tsx';
import { Notice, Toolbar } from '../layout/toolbar.tsx';
import { Button } from '../ui/button.tsx';
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '../ui/dialog.tsx';
import { Field, Input } from '../ui/input.tsx';
import { ChoiceRow, Section } from '../ui/section.tsx';
import { FormDialog, type Site, useAdminSites, useLoad } from './common.tsx';

const roomsSchema = z.object({ rooms: z.array(roomSchema) });
const teachersSchema = z.object({ teachers: z.array(roomTeacherSchema) });
const usersSchema = z.object({ users: z.array(userSchema) });
type Room = z.infer<typeof roomSchema>;

export function SitesPage() {
  return (
    <RequireRole anyOf={['school_admin']}>
      <SitesPanel />
    </RequireRole>
  );
}

// Nom so'raydigan bitta maydonli dialog (bino, xona, domen).
function NameDialog(props: {
  title: string;
  label: string;
  initial?: string;
  hint?: string;
  allowEmpty?: boolean;
  onSave: (value: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const t = useT();
  const [value, setValue] = useState(props.initial ?? '');
  return (
    <FormDialog
      title={props.title}
      description={props.hint}
      submitLabel={t('common.save')}
      disabled={!props.allowEmpty && value.trim() === ''}
      onSubmit={async () => {
        await props.onSave(value.trim());
      }}
      onClose={props.onClose}
    >
      <Field label={props.label}>
        <Input value={value} maxLength={100} autoFocus onChange={(e) => setValue(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

function SitesPanel() {
  const api = useApi();
  const t = useT();
  const errorText = useErrorText();
  const { sites, orgWide, error, reload } = useAdminSites(['school_admin']);
  const [selected, setSelected] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const site = sites?.find((s) => s.id === selected) ?? sites?.[0];

  return (
    <>
      <Toolbar title={t('nav.sites')} subtitle={t('sites.subtitle')}>
        {orgWide && <Button onClick={() => setAdding(true)}>{t('sites.add')}</Button>}
      </Toolbar>
      {error ? <Notice tone="error">{errorText(error)}</Notice> : null}
      {!sites && !error && <Notice>{t('common.loading')}</Notice>}
      {sites && !site && <Notice>{t('sites.empty')}</Notice>}
      {sites && site && (
        <div className="flex flex-col gap-5 p-5 md:flex-row">
          <ul className="group-box h-fit shrink-0 md:w-56">
            {sites.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  aria-current={s.id === site.id}
                  className="group-row w-full text-left text-[13px] hover:bg-hover aria-[current=true]:font-semibold"
                  onClick={() => setSelected(s.id)}
                >
                  {s.name}
                </button>
              </li>
            ))}
          </ul>
          <SiteDetail key={site.id} site={site} orgWide={orgWide} onChanged={reload} />
        </div>
      )}
      {adding && (
        <NameDialog
          title={t('sites.add')}
          label={t('sites.name')}
          onSave={async (name) => {
            await api.send('POST', '/api/v1/sites', { name }, null);
            reload();
          }}
          onClose={() => setAdding(false)}
        />
      )}
    </>
  );
}

function SiteDetail(props: { site: Site; orgWide: boolean; onChanged: () => void }) {
  const api = useApi();
  const t = useT();
  const errorText = useErrorText();
  const { site } = props;
  const [dialog, setDialog] = useState<'rename' | 'domain' | 'room' | null>(null);
  const [renaming, setRenaming] = useState<Room | null>(null);
  const [assigning, setAssigning] = useState<Room | null>(null);
  // Xonalar va har birining o'qituvchilari birga o'qiladi.
  const rooms = useLoad(site.id, async (signal) => {
    const { rooms: list } = await api.get(`/api/v1/sites/${site.id}/rooms`, roomsSchema, signal);
    return Promise.all(
      list.map(async (room) => ({
        room,
        teachers: (await api.get(`/api/v1/rooms/${room.id}/teachers`, teachersSchema, signal)).teachers,
      })),
    );
  });
  const close = () => setDialog(null);
  const domain = site.meshDomainId === null ? t('sites.domain.unset') : site.meshDomainId || t('sites.domain.default');

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-5">
      <Section title={site.name}>
        <div className="group-row flex-wrap">
          <span className="flex-1 text-[13px]">
            {t('sites.domain')}: <b>{domain}</b>
          </span>
          {props.orgWide && (
            <>
              <Button variant="secondary" size="sm" onClick={() => setDialog('domain')}>
                {t('sites.domain.change')}
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setDialog('rename')}>
                {t('sites.rename')}
              </Button>
            </>
          )}
        </div>
      </Section>
      <Section title={t('sites.rooms')}>
        {rooms.error ? <Notice tone="error">{errorText(rooms.error)}</Notice> : null}
        {rooms.data?.length === 0 && <Notice>{t('sites.rooms.empty')}</Notice>}
        {rooms.data?.map(({ room, teachers }) => (
          <div key={room.id} className="group-row flex-wrap">
            <span className="text-[13px] font-medium">{room.name}</span>
            <span className="min-w-0 flex-1 truncate text-[12px] text-muted-foreground">
              {teachers.map((x) => x.displayName).join(', ') || t('sites.room.noTeachers')}
            </span>
            <Button variant="secondary" size="sm" onClick={() => setAssigning(room)}>
              {t('sites.room.teachers', { name: room.name })}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setRenaming(room)}>
              {t('sites.room.rename', { name: room.name })}
            </Button>
          </div>
        ))}
      </Section>
      <div>
        <Button onClick={() => setDialog('room')}>{t('sites.room.add')}</Button>
      </div>

      {dialog === 'rename' && (
        <NameDialog
          title={t('sites.rename')}
          label={t('sites.name')}
          initial={site.name}
          onSave={async (name) => {
            await api.send('PATCH', `/api/v1/sites/${site.id}`, { name }, null);
            props.onChanged();
          }}
          onClose={close}
        />
      )}
      {dialog === 'domain' && (
        <NameDialog
          title={t('sites.domain.change')}
          label={t('sites.domain')}
          hint={t('sites.domain.hint')}
          initial={site.meshDomainId ?? ''}
          allowEmpty
          onSave={async (meshDomainId) => {
            await api.send('PUT', `/api/v1/sites/${site.id}/mesh-domain`, { meshDomainId }, null);
            props.onChanged();
          }}
          onClose={close}
        />
      )}
      {dialog === 'room' && (
        <NameDialog
          title={t('sites.room.add')}
          label={t('sites.name')}
          onSave={async (name) => {
            await api.send('POST', `/api/v1/sites/${site.id}/rooms`, { name }, null);
            rooms.reload();
          }}
          onClose={close}
        />
      )}
      {renaming && (
        <NameDialog
          title={t('sites.room.rename', { name: renaming.name })}
          label={t('sites.name')}
          initial={renaming.name}
          onSave={async (name) => {
            await api.send('PATCH', `/api/v1/rooms/${renaming.id}`, { name }, null);
            rooms.reload();
          }}
          onClose={() => setRenaming(null)}
        />
      )}
      {assigning && (
        <TeachersDialog siteId={site.id} room={assigning} onChanged={rooms.reload} onClose={() => setAssigning(null)} />
      )}
    </div>
  );
}

function TeachersDialog(props: { siteId: string; room: Room; onChanged: () => void; onClose: () => void }) {
  const api = useApi();
  const t = useT();
  const errorText = useErrorText();
  const [failed, setFailed] = useState<string | null>(null);
  // Belgi bosilishi bilan o'zgaradi; server rad etsa qaytariladi.
  const [chosen, setChosen] = useState<Record<string, boolean>>({});
  const state = useLoad(props.room.id, async (signal) => {
    const [{ users }, { teachers }] = await Promise.all([
      api.get(`/api/v1/users?siteId=${props.siteId}`, usersSchema, signal),
      api.get(`/api/v1/rooms/${props.room.id}/teachers`, teachersSchema, signal),
    ]);
    const candidates = users.filter((u) => u.roles.some((r) => r.role === 'teacher' && r.siteId === props.siteId));
    return { candidates, assigned: new Set(teachers.map((x) => x.userId)) };
  });
  const toggle = async (userId: string, assigned: boolean) => {
    setFailed(null);
    setChosen((c) => ({ ...c, [userId]: assigned }));
    try {
      await api.send(assigned ? 'PUT' : 'DELETE', `/api/v1/rooms/${props.room.id}/teachers/${userId}`, undefined, null);
    } catch (err) {
      setFailed(errorText(err));
      setChosen((c) => ({ ...c, [userId]: !assigned }));
    }
    props.onChanged();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>{t('sites.room.teachers', { name: props.room.name })}</DialogTitle>
        <div className="group-box mt-3 max-h-80 overflow-y-auto">
          {state.data?.candidates.length === 0 && <Notice>{t('sites.room.noCandidates')}</Notice>}
          {state.data?.candidates.map((u) => (
            <ChoiceRow
              key={u.id}
              control={
                <input
                  type="checkbox"
                  checked={chosen[u.id] ?? state.data?.assigned.has(u.id) ?? false}
                  onChange={(e) => void toggle(u.id, e.target.checked)}
                />
              }
            >
              {u.displayName}
            </ChoiceRow>
          ))}
        </div>
        {(failed ?? (state.error ? errorText(state.error) : null)) && (
          <p className="mt-2 text-[12px] text-destructive" role="alert">
            {failed ?? errorText(state.error)}
          </p>
        )}
        <DialogFooter>
          <Button variant="secondary" onClick={props.onClose}>
            {t('common.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
