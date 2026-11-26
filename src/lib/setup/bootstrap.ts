import { z } from "zod";

const adminSchema = z.object({
  username: z
    .string()
    .trim()
    .toLowerCase()
    .min(3)
    .max(30)
    .regex(/^[a-z0-9_.]+$/),
  email: z.email().transform((value) => value.trim().toLowerCase()),
});

export function bootstrapAdmin(source: { username?: string; email?: string }) {
  const parsed = adminSchema.safeParse({
    username: source.username || "superadmin",
    email: source.email,
  });
  if (!parsed.success)
    throw new Error(
      "Укажите --email с адресом первого администратора. Логин --username: 3–30 латинских букв, цифр, точек или подчёркиваний. Для демонстрационных аккаунтов используйте --demo.",
    );
  return {
    ...parsed.data,
    role: "SUPER_ADMIN" as const,
    firstName: "Главный",
    lastName: "Администратор",
  };
}
