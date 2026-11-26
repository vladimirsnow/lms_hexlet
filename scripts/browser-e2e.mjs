import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { once } from "node:events";
import { chromium } from "playwright";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client";
import { hashPassword } from "../src/lib/auth/password.ts";

const base = process.env.E2E_BASE_URL,
  password = process.env.E2E_PASSWORD;
const address = new URL(process.env.DATABASE_URL || "http://invalid");
if (
  process.env.E2E_MODE !== "true" ||
  !base ||
  !password ||
  address.pathname !== "/lms_e2e" ||
  !["127.0.0.1", "localhost"].includes(address.hostname)
)
  throw new Error("Browser fixtures require an isolated local lms_e2e database.");
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});
const suffix = randomUUID().slice(0, 8);
const output = `.local-services/browser-check-${suffix}`;
await mkdir(output, { recursive: true });
const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let browser,
  server,
  serverLog = "";
const appArguments = [
  "node_modules/next/dist/bin/next",
  "start",
  "--hostname",
  "127.0.0.1",
  "--port",
  new URL(base).port,
];

async function user(role, key) {
  const id = randomUUID(),
    username = `ui_${key}_${suffix}`,
    email = `${username}@kzhexly.test`;
  await prisma.user.create({
    data: {
      id,
      name: `UI ${key}`,
      firstName: "UI",
      lastName: key,
      email,
      normalizedEmail: email,
      username,
      displayUsername: username,
      emailVerified: true,
      role,
      status: "ACTIVE",
      mustChangePassword: false,
      accounts: {
        create: { providerId: "credential", accountId: id, password: await hashPassword(password) },
      },
    },
  });
  return { id, username };
}
async function login(context, username) {
  context.setDefaultTimeout(30000);
  context.setDefaultNavigationTimeout(60000);
  const page = await context.newPage();
  page.on("pageerror", (error) => console.error("Browser page error:", error.message));
  page.on("console", (message) => {
    if (message.type() === "error") console.error("Browser console:", message.text());
  });
  await page.goto(`${base}/login?locale=ru`, { waitUntil: "networkidle" });
  await page.locator("#login-identifier").fill(username);
  await page.locator("#login-password").fill(password);
  await page.locator(".auth-submit").click();
  await page.waitForURL(/\/(student|teacher)(?:\?|$)/);
  await page.waitForLoadState("networkidle");
  return page;
}
async function api(context, path, method = "GET", body) {
  const headers = { Origin: base };
  if (method !== "GET") {
    const csrf = await context.request.get(`${base}/api/v1/security/csrf`);
    headers["X-CSRF-Token"] = (await csrf.json()).token;
  }
  return context.request.fetch(`${base}${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { data: body }),
  });
}
async function saved(page) {
  await page
    .locator(".workflow-draft-toolbar [role=status]")
    .filter({ hasText: /^Сохранено$/ })
    .waitFor();
}
async function noOverflow(page) {
  assert(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
    `Horizontal viewport overflow: ${page.url()}`,
  );
}

try {
  const [teacher, student, other, reference] = await Promise.all([
    user("TEACHER", "teacher"),
    user("STUDENT", "student"),
    user("STUDENT", "other"),
    prisma.course.findFirstOrThrow(),
  ]);
  const yearNumber = new Date().getUTCFullYear();
  const year = await prisma.academicYear.create({
    data: {
      name: `UI year ${suffix}`,
      startsOn: new Date(`${yearNumber}-01-01Z`),
      endsOn: new Date(`${yearNumber}-12-31Z`),
    },
  });
  const term = await prisma.term.create({
    data: {
      academicYearId: year.id,
      name: "UI term",
      startsOn: year.startsOn,
      endsOn: year.endsOn,
    },
  });
  const group = await prisma.studyGroup.create({
    data: {
      name: `UI group ${suffix}`,
      academicYearId: year.id,
      specialtyId: reference.specialtyId,
      curatorId: teacher.id,
      courseYear: 1,
    },
  });
  const course = await prisma.course.create({
    data: {
      slug: `ui-course-${suffix}`,
      title: `UI daily work ${suffix}`,
      category: "PM",
      academicYearId: year.id,
      termId: term.id,
      subjectId: reference.subjectId,
      specialtyId: reference.specialtyId,
      createdById: teacher.id,
      status: "PUBLISHED",
      teacherAssignments: { create: { teacherId: teacher.id, assignedById: teacher.id } },
      enrollments: {
        create: { studentId: student.id, groupId: group.id },
      },
    },
  });
  await prisma.groupMember.create({ data: { groupId: group.id, studentId: student.id } });
  const tomorrow = new Date();
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const schedule = await prisma.scheduleEntry.create({
    data: {
      termId: term.id,
      groupId: group.id,
      courseId: course.id,
      teacherId: teacher.id,
      dayOfWeek: tomorrow.getUTCDay() || 7,
      startMinute: 540,
      endMinute: 600,
      weekPattern: "EVERY",
      room: "UI room",
      createdById: teacher.id,
    },
  });
  const assignment = await prisma.assignment.create({
    data: {
      courseId: course.id,
      title: `Autosave ${suffix}`,
      type: "FILE_OR_TEXT",
      maxScore: 50,
      status: "PUBLISHED",
      createdById: teacher.id,
      dueAt: new Date(Date.now() + 86400000),
    },
  });
  await prisma.assignment.createMany({
    data: Array.from({ length: 11 }, (_, index) => ({
      courseId: course.id,
      title: `UI task ${index} ${suffix}`,
      type: "TEXT",
      maxScore: 100,
      status: "PUBLISHED",
      createdById: teacher.id,
      dueAt: new Date(Date.now() + (index === 0 ? -3600000 : 86400000)),
    })),
  });
  const test = await prisma.test.create({
    data: {
      courseId: course.id,
      title: `Essay ${suffix}`,
      status: "PUBLISHED",
      attemptsAllowed: 2,
      createdById: teacher.id,
    },
  });
  await prisma.testAttempt.createMany({
    data: [
      {
        testId: test.id,
        studentId: student.id,
        attemptNo: 1,
        questionOrder: [],
        status: "GRADED",
        score: 8,
        maxScore: 10,
        gradedAt: new Date(),
      },
      {
        testId: test.id,
        studentId: student.id,
        attemptNo: 2,
        questionOrder: [],
        status: "NEEDS_REVIEW",
        maxScore: 10,
        submittedAt: new Date(),
      },
    ],
  });
  await prisma.finalGrade.create({
    data: {
      courseId: course.id,
      studentId: student.id,
      score: 92,
      gradeLabel: "Approved final",
      setById: teacher.id,
    },
  });
  await prisma.lessonGrade.create({
    data: {
      groupId: group.id,
      studentId: student.id,
      lessonKey: `manual:${schedule.id}`,
      sessionDate: new Date(new Date().toISOString().slice(0, 10)),
      value: 93,
      setById: teacher.id,
    },
  });
  server = spawn(process.execPath, appArguments, {
    env: process.env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout.on("data", (chunk) => {
    serverLog = (serverLog + chunk).slice(-12000);
  });
  server.stderr.on("data", (chunk) => {
    serverLog = (serverLog + chunk).slice(-12000);
  });
  let ready = false;
  for (let attempt = 0; attempt < 90; attempt++) {
    try {
      ready = (await fetch(`${base}/login`, { signal: AbortSignal.timeout(3000) })).ok;
    } catch {
      /* starting */
    }
    if (ready) break;
    if (server.exitCode !== null) throw new Error("Browser verification server exited.");
    await wait(500);
  }
  assert(ready, "Browser verification server did not become ready.");
  const executablePath =
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
    (process.platform === "linux" &&
    (await import("node:fs")).existsSync("/usr/bin/google-chrome-stable")
      ? "/usr/bin/google-chrome-stable"
      : undefined);
  browser = await chromium.launch({ headless: true, executablePath });
  const studentContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const teacherContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const otherContext = await browser.newContext();
  const [page, teacherPage] = await Promise.all([
    login(studentContext, student.username),
    login(teacherContext, teacher.username),
    login(otherContext, other.username),
  ]);
  assert(
    (await page
      .locator(".student-dashboard-stats article")
      .first()
      .locator("strong")
      .textContent()) === "12",
    "Student summary did not count all twelve assignments.",
  );
  assert(
    (await page
      .locator(".student-dashboard-stats article")
      .nth(1)
      .locator("strong")
      .textContent()) === "1",
    "Overdue work is missing.",
  );
  await page.screenshot({ path: `${output}/student-desktop.png`, fullPage: true });
  console.info("PASS browser login and complete workload counts");
  await page.goto(`${base}/student/tasks`, { waitUntil: "networkidle" });
  assert(
    (await page.locator(".workflow-task-list > li").count()) === 12,
    "Full task list is incomplete.",
  );
  await page.goto(`${base}/assignments/${assignment.id}`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Начать выполнение", exact: true }).click();
  await page.locator(".workflow-draft-editor textarea").waitFor();
  await page.waitForLoadState("networkidle");
  const draft = await prisma.submission.findFirstOrThrow({
    where: { assignmentId: assignment.id, studentId: student.id },
  });
  await page.locator(".workflow-draft-editor textarea").fill("  First answer\n");
  await page.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/v1/submissions/${draft.id}`) &&
      response.request().method() === "PATCH",
  );
  await saved(page);
  console.info("PASS browser first autosave and preserved whitespace");
  assert(
    (await prisma.submission.findUniqueOrThrow({ where: { id: draft.id } })).textContent ===
      "  First answer\n",
    "Autosave lost answer formatting.",
  );
  const second = await studentContext.newPage();
  await second.goto(`${base}/assignments/${assignment.id}`, { waitUntil: "networkidle" });
  await page.locator(".workflow-draft-editor textarea").fill("Newer answer");
  await page.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/v1/submissions/${draft.id}`) &&
      response.request().method() === "PATCH",
  );
  await saved(page);
  await second.locator(".workflow-draft-editor textarea").fill("Stale answer from another tab");
  await second.getByRole("alert").filter({ hasText: "другой вкладке" }).waitFor();
  assert(
    (await prisma.submission.findUniqueOrThrow({ where: { id: draft.id } })).textContent ===
      "Newer answer",
    "A stale browser tab overwrote newer work.",
  );
  await second.close();
  assert(
    (
      await api(studentContext, `/api/v1/submissions/${draft.id}/submit`, "POST", {
        expectedUpdatedAt: draft.updatedAt.toISOString(),
      })
    ).status() === 409,
    "A stale tab could submit an unseen version of the answer.",
  );
  assert(
    (await prisma.submission.findUniqueOrThrow({ where: { id: draft.id } })).status === "DRAFT",
    "Version conflict submitted the answer.",
  );
  console.info("PASS browser stale-tab protection");
  assert(
    (await api(teacherContext, `/api/v1/submissions/${draft.id}`)).status() === 404,
    "Teacher can read an unsubmitted draft.",
  );
  const staffList = await (
    await api(teacherContext, `/api/v1/assignments/${assignment.id}/submissions`)
  ).json();
  assert(
    !staffList.submissions.some((row) => row.id === draft.id),
    "Draft leaked in the teacher's review list.",
  );
  await page.locator(".workflow-draft-editor textarea").fill("Answer before file upload");
  await page.locator(".course-file-upload input[type=file]").setInputFiles({
    name: "browser-answer.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\nBrowser fixture\n%%EOF"),
  });
  await page.locator(".course-file-upload button[type=submit]").click();
  await page.getByRole("link", { name: "browser-answer.pdf" }).waitFor();
  await page.waitForLoadState("networkidle");
  assert(
    (await page.locator(".workflow-draft-editor textarea").inputValue()) ===
      "Answer before file upload",
    "File upload discarded the unsaved answer.",
  );
  const file = await prisma.submissionFile.findFirstOrThrow({ where: { submissionId: draft.id } });
  console.info("PASS browser file upload preserves answer");
  assert(
    (await api(teacherContext, `/api/v1/files/${file.fileId}/download`)).status() === 404,
    "Teacher can download an unsubmitted draft attachment.",
  );
  assert(
    (await api(otherContext, `/api/v1/files/${file.fileId}/download`)).status() === 404,
    "A different student can download the attachment.",
  );
  await page.locator(".workflow-draft-editor textarea").fill("Final answer sent immediately");
  await page.getByRole("button", { name: "Отправить преподавателю", exact: true }).click();
  await page.locator(".workflow-draft-editor").waitFor({ state: "hidden" });
  const submitted = await prisma.submission.findUniqueOrThrow({ where: { id: draft.id } });
  assert(
    submitted.status === "SUBMITTED" && submitted.textContent === "Final answer sent immediately",
    "Submit did not flush the final edit.",
  );
  assert(
    (await api(teacherContext, `/api/v1/files/${file.fileId}/download`)).status() === 200,
    "Submitted attachment is unavailable to the assigned teacher.",
  );
  await teacherPage.reload({ waitUntil: "networkidle" });
  console.info("PASS browser final-edit submission and teacher access");
  assert(
    (await teacherPage.locator(".teacher-home-hero-stats").innerText()).includes("2"),
    "Assignments and essay reviews are not both represented in the teacher queue.",
  );
  assert(
    (
      await api(teacherContext, `/api/v1/submissions/${draft.id}/grade`, "POST", {
        score: 44,
        feedback: "=2+2",
      })
    ).status() === 200,
    "Teacher could not grade the submitted answer.",
  );
  await teacherPage.reload({ waitUntil: "networkidle" });
  await teacherPage.screenshot({ path: `${output}/teacher-desktop.png`, fullPage: true });
  await page.goto(`${base}/student/grades`, { waitUntil: "networkidle" });
  assert(
    (await page.locator(".gradebook-table tbody tr").count()) === 4,
    "Unified gradebook did not include four result kinds.",
  );
  assert(
    (await page.locator(".workflow-final-results").innerText()).includes("Approved final"),
    "Approved final grade is missing.",
  );
  const exported = await api(studentContext, "/api/v1/me/results/export");
  assert(
    exported.status() === 200 && (await exported.text()).includes("'=2+2"),
    "CSV export did not escape formula-like feedback.",
  );
  const strangerResults = await (
    await api(otherContext, `/api/v1/me/results?studentId=${student.id}`)
  ).json();
  assert(strangerResults.results.length === 0, "Personal results leaked to a different student.");
  assert(
    (await api(teacherContext, "/api/v1/me/results")).status() === 403,
    "Staff can call the student-only results endpoint.",
  );
  await page.screenshot({ path: `${output}/results-desktop.png`, fullPage: true });
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    for (const path of ["/student", "/student/tasks", "/student/grades"]) {
      await page.goto(`${base}${path}`, { waitUntil: "networkidle" });
      await noOverflow(page);
    }
    await page.screenshot({ path: `${output}/results-${width}.png`, fullPage: true });
    await teacherPage.setViewportSize({ width, height: 844 });
    await teacherPage.reload({ waitUntil: "networkidle" });
    await noOverflow(teacherPage);
  }
  console.info(
    `PASS browser autosave, tab conflicts, private drafts/files, final-edit submission, role queues, four-kind results, CSV and 320/390px layouts. Screenshots: ${output}`,
  );
  await browser.close();
  browser = undefined;
  server.kill("SIGTERM");
  await Promise.race([once(server, "exit"), wait(5000)]);
  assert(server.exitCode !== null, "Public verification server did not stop.");
  server = spawn(process.execPath, appArguments, {
    env: { ...process.env, PUBLIC_CATALOG_ENABLED: "false", SEO_INDEXING_ENABLED: "true" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [server.stdout, server.stderr])
    stream.on("data", (chunk) => {
      serverLog = (serverLog + chunk).slice(-12000);
    });
  let privateReady = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      privateReady = (await fetch(`${base}/login`, { signal: AbortSignal.timeout(3000) })).ok;
    } catch {
      /* starting */
    }
    if (privateReady || server.exitCode !== null) break;
    await wait(500);
  }
  assert(privateReady, "Private verification server did not start.");
  for (const path of ["/catalog", `/catalog/${course.slug}`]) {
    const response = await fetch(`${base}${path}`);
    const body = await response.text();
    assert(
      response.status === 404 && !body.includes(course.title),
      `Closed catalog guard failed for ${path}: HTTP ${response.status}, title exposed=${body.includes(course.title)}.`,
    );
  }
  const sitemap = await fetch(`${base}/sitemap.xml`);
  assert(
    sitemap.ok && !(await sitemap.text()).includes("/catalog"),
    "Private sitemap contains catalog pages.",
  );
  console.info("PASS private catalog routes, metadata and sitemap");
} catch (error) {
  for (const [index, page] of (
    browser?.contexts().flatMap((context) => context.pages()) ?? []
  ).entries()) {
    await page
      .screenshot({ path: `${output}/failure-${index}.png`, fullPage: true })
      .catch(() => undefined);
  }
  console.error(serverLog);
  throw error;
} finally {
  await browser?.close();
  await prisma.$disconnect();
  if (server && server.exitCode === null) {
    server.kill("SIGTERM");
    await Promise.race([once(server, "exit"), wait(5000)]);
  }
}
