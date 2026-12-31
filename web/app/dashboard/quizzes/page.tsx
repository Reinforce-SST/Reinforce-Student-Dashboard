import type { Metadata } from "next";
import QuizzesClient from "./QuizzesClient";

export const metadata: Metadata = {
  title: "Weekly Quizzes · Reinforce SST",
  description: "Take the Reinforce weekly 10-question quiz and earn merit points for every correct answer.",
};

export default function QuizzesPage() {
  return <QuizzesClient />;
}
