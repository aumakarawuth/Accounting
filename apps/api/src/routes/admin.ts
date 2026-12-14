import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import type { AuthAdapter } from '../auth.js';
import { withUser } from '../db.js';
import { HttpError } from '../errors.js';
import { requireUser } from '../guard.js';
import { hashPassword, temporaryPassword } from '../passwords.js';
import { AdminResetStudent, AssignTeacher, AuditQuery, ClassroomParams, CreateClassroom, CreateStaff, PurgeClassroom, ResetPassword, SetActive, UserParams, WorksheetFormats } from '../schemas-auth.js';

// ผู้ดูแลระบบ: ครู/ห้อง และ audit log ของโรงเรียนตัวเอง (DB ตรวจบทบาทและโรงเรียนซ้ำ)
export function adminRoutes(app: FastifyInstance, deps: { pool: pg.Pool; auth: AuthAdapter }) {
  const { pool, auth } = deps;
  const admin = (req: Parameters<typeof requireUser>[1]) => requireUser(auth, req, ['admin']);

  app.get('/admin/staff', async (req) =>
    withUser(pool, await admin(req), async (c) => (await c.query(
      `select u.id, u.email, u.display_name as name, u.role, u.active,
              (select count(*)::int from acc.classrooms r where r.teacher_id = u.id) as classrooms
         from acc.users u
        where u.role <> 'student' and u.school_id = app.current_school_id()
        order by u.active desc, u.role, u.display_name`)).rows));

  // เข้าดูในฐานะครู: เซสชันนี้ใช้ตัวตนครูจนกด "กลับหน้าผู้ดูแล" (POST /auth/stop-acting)
  app.post('/admin/act-as', async (req) => {
    const { userId: id } = UserParams.parse(req.body);
    const user = await admin(req);
    if (!user.tokenHash) throw new HttpError(401, 'unauthenticated', 'ต้องเข้าใช้งานก่อน');
    const name = await withUser(pool, user, async (c) => (await c.query('select app.session_act_as($1, $2) n', [user.tokenHash, id])).rows[0].n);
    return { ok: true, teacher: name };
  });

  app.post('/admin/staff', async (req, reply) => {
    const body = CreateStaff.parse(req.body);
    const temp = temporaryPassword();
    const h = await hashPassword(temp);
    const id = await withUser(pool, await admin(req), async (c) =>
      (await c.query('select acc.admin_create_staff($1, $2, $3, $4) id', [body.email, body.name, body.role, h])).rows[0].id);
    return reply.code(201).send({ id, tempPassword: temp });
  });

  app.post('/admin/users/:userId/reset-password', async (req) => {
    const { userId } = UserParams.parse(req.params);
    const { password } = ResetPassword.parse(req.body ?? {});
    const temp = password || temporaryPassword();
    const h = await hashPassword(temp);
    await withUser(pool, await admin(req), (c) => c.query('select acc.admin_reset_password($1, $2)', [userId, h]));
    return { tempPassword: temp };
  });

  // ลบได้เฉพาะบัญชีที่ยังไม่มีงานในระบบ (ไม่งั้น 409 ให้ใช้ปิดบัญชี)
  app.post('/admin/users/:userId/delete', async (req) => {
    const { userId } = UserParams.parse(req.params);
    await withUser(pool, await admin(req), (c) => c.query('select acc.admin_delete_user($1)', [userId]));
    return { ok: true };
  });

  // รีเซ็ตรหัสนักเรียนด้วยรหัสนักเรียน (ผู้ดูแลไม่มีรายชื่อนักเรียนในหน้า) ว่าง = สุ่ม
  app.post('/admin/students/reset-password', async (req) => {
    const { studentCode, password } = AdminResetStudent.parse(req.body);
    const temp = password || temporaryPassword();
    const h = await hashPassword(temp);
    const name = await withUser(pool, await admin(req), async (c) => {
      const u = (await c.query(`select id, display_name from acc.users where role = 'student' and lower(student_code) = lower($1)`, [studentCode])).rows;
      if (u.length !== 1) throw new HttpError(404, 'not_found', 'ไม่พบรหัสนักเรียนนี้ในโรงเรียน');
      await c.query('select acc.admin_reset_password($1, $2)', [u[0].id, h]);
      return u[0].display_name as string;
    });
    return { studentCode, name, tempPassword: temp };
  });

  app.post('/admin/users/:userId/active', async (req) => {
    const { userId } = UserParams.parse(req.params);
    const { active } = SetActive.parse(req.body);
    await withUser(pool, await admin(req), (c) => c.query('select acc.admin_set_active($1, $2)', [userId, active]));
    return { ok: true };
  });

  // ค่าตั้งของโรงเรียน: แบบกระดาษทำการที่เปิดใช้ (6 / 8 / 10 ช่อง)
  app.get('/admin/settings', async (req) =>
    withUser(pool, await admin(req), async (c) => (await c.query(
      `select worksheet_formats::int[] as "worksheetFormats" from acc.schools where id = app.current_school_id()`)).rows[0]));

  app.post('/admin/settings/worksheet', async (req) => {
    const { formats } = WorksheetFormats.parse(req.body);
    return withUser(pool, await admin(req), async (c) => ({
      worksheetFormats: (await c.query('select acc.admin_set_worksheet_formats($1::smallint[])::int[] f', [formats])).rows[0].f as number[],
    }));
  });

  app.get('/admin/classrooms', async (req) =>
    withUser(pool, await admin(req), async (c) => (await c.query(
      `select r.id, r.name, r.teacher_id as "teacherId", t.display_name as "teacherName",
              (select count(*)::int from acc.enrollments e where e.classroom_id = r.id) as students,
              coalesce(k.companies, 0) as companies
         from acc.classrooms r join acc.users t on t.id = r.teacher_id
         left join acc.admin_classroom_company_counts() k on k.classroom_id = r.id
        order by r.name`)).rows));

  app.post('/admin/classrooms', async (req, reply) => {
    const body = CreateClassroom.parse(req.body);
    const id = await withUser(pool, await admin(req), async (c) =>
      (await c.query('select acc.admin_create_classroom($1, $2) id', [body.name, body.teacherId])).rows[0].id);
    return reply.code(201).send({ id });
  });

  app.post('/admin/classrooms/:classroomId/teacher', async (req) => {
    const { classroomId } = ClassroomParams.parse(req.params);
    const { teacherId } = AssignTeacher.parse(req.body);
    await withUser(pool, await admin(req), (c) => c.query('select acc.admin_assign_teacher($1, $2)', [classroomId, teacherId]));
    return { ok: true };
  });

  // ลบทั้งห้องถาวร (จบปีการศึกษา/ห้องทดลอง): บริษัท รายการบัญชี งานที่มอบหมาย และบัญชีนักเรียนที่ไม่ได้อยู่ห้องอื่น
  // ห้องใหญ่ลบหลายหมื่นแถว ให้เวลามากกว่าคำขอปกติ (30 วินาที)
  app.post('/admin/classrooms/:classroomId/purge', async (req) => {
    const { classroomId } = ClassroomParams.parse(req.params);
    const { confirmName, deleteStudents } = PurgeClassroom.parse(req.body);
    const row = await withUser(pool, await admin(req), async (c) => {
      await c.query(`set local statement_timeout = '120s'`);
      return (await c.query(
        `select companies, entries, students_deleted as "studentsDeleted", students_kept as "studentsKept"
           from acc.admin_purge_classroom($1, $2, $3)`, [classroomId, confirmName, deleteStudents])).rows[0];
    });
    return row as { companies: number; entries: number; studentsDeleted: number; studentsKept: number };
  });

  // audit log ทีละ 50 แถว ย้อนหลังด้วย ?before=<id>; บอกเฉพาะชื่อฟิลด์ที่เปลี่ยน ไม่ส่งค่าทั้งแถว
  app.get('/admin/audit', async (req) => {
    const { before } = AuditQuery.parse(req.query);
    return withUser(pool, await admin(req), async (c) => (await c.query(
      `select a.id, a.at, a.table_name as "table", a.op, a.row_pk as "rowPk", a.client,
              u.display_name as "userName", u.student_code as "userCode",
              case when a.op = 'UPDATE' then
                (select coalesce(array_agg(k order by k), '{}') from jsonb_object_keys(a.new_row) k
                  where k not in ('version') and a.new_row->k is distinct from a.old_row->k)
              end as changed,
              case when a.op not in ('INSERT','UPDATE','DELETE') then a.new_row end as detail,
              -- ทำกับใคร/อะไร (อ่านผ่าน RLS ของผู้ดูแล: เห็นเฉพาะในโรงเรียนตัวเอง)
              case
                when a.op = 'IMPORT_STUDENTS' or a.table_name = 'classrooms' then
                  (select r.name from acc.classrooms r where r.id::text = a.row_pk)
                when a.table_name in ('users', 'credentials') then
                  (select concat_ws(' ', t.student_code, t.display_name) from acc.users t where t.id::text = a.row_pk)
              end as target
         from acc.audit_log a left join acc.users u on u.id = a.user_id
        where ($1::bigint is null or a.id < $1)
        order by a.id desc limit 50`, [before ?? null])).rows);
  });
}
