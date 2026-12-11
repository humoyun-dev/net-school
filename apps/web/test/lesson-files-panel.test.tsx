// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';
import { LessonFilesPanel } from '../src/classroom/lesson-files-panel.tsx';
import { AT, id, orgAdmin, renderPage } from './support/admin.tsx';

afterEach(cleanup);

const ROOM = id(20);
const LESSON = id(21);
const file = (n: number, over: Record<string, unknown> = {}) => ({
  id: id(100 + n),
  lessonId: LESSON,
  kind: 'submission',
  name: `ish-${n}.zip`,
  size: 2_500_000,
  createdAt: AT,
  hostname: 'pc-01',
  ...over,
});

describe('lesson files', () => {
  test('lists submissions with a download link', async () => {
    const { gets } = renderPage(<LessonFilesPanel roomId={ROOM} lessonId={null} canShare={false} />, orgAdmin, {
      get: () => ({ lessonId: LESSON, files: [file(1)] }),
    });
    const link = await screen.findByRole('link', { name: 'ish-1.zip' });
    expect(link.getAttribute('href')).toBe(`/api/v1/lesson-files/${id(101)}/content`);
    expect(screen.getByText('pc-01')).toBeTruthy();
    expect(screen.queryByLabelText('Sinfga fayl yuborish')).toBeNull();
    expect(gets).toEqual([`/api/v1/rooms/${ROOM}/lesson-files`]);
  });

  test('the teacher sends a file to the class', async () => {
    const { sent } = renderPage(<LessonFilesPanel roomId={ROOM} lessonId={LESSON} canShare />, orgAdmin, {
      get: () => ({ lessonId: LESSON, files: [] }),
      send: () => file(2, { kind: 'material', hostname: null }),
    });
    const picked = new File(['x'], 'Vazifa 1.docx');
    fireEvent.change(await screen.findByLabelText('Sinfga fayl yuborish'), { target: { files: [picked] } });
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      method: 'UPLOAD',
      path: `/api/v1/lessons/${LESSON}/files?name=Vazifa+1.docx`,
    });
  });

  test('a file is deleted after confirmation', async () => {
    const { sent } = renderPage(<LessonFilesPanel roomId={ROOM} lessonId={null} canShare={false} />, orgAdmin, {
      get: () => ({ lessonId: LESSON, files: [file(1)] }),
    });
    fireEvent.click(await screen.findByRole('button', { name: "ish-1.zipni o'chirish" }));
    expect(sent).toEqual([]);
    fireEvent.click(await screen.findByRole('button', { name: 'Tasdiqlash' }));
    await waitFor(() => expect(sent[0]).toMatchObject({ method: 'DELETE', path: `/api/v1/lesson-files/${id(101)}` }));
  });

  test('stays out of the way when there is nothing to show', async () => {
    const { gets, container } = renderPage(
      <LessonFilesPanel roomId={ROOM} lessonId={null} canShare={false} />,
      orgAdmin,
      {
        get: () => ({ lessonId: null, files: [] }),
      },
    );
    await waitFor(() => expect(gets).toHaveLength(1));
    expect(container.textContent).toBe('');
  });
});
