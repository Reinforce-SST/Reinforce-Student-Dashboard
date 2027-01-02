import type { Metadata } from "next";
import AdminQuizzesClient from "./AdminQuizzesClient";

export const metadata: Metadata = {
  title: "Weekly Quizzes | Reinforce Club Admin",
  description: "Upload questions, schedule weekly quizzes, and review student performance.",
};

export default function AdminQuizzesPage() {
  return <AdminQuizzesClient />;
}
