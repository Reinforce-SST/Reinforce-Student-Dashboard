import type { Metadata } from "next";
import QuizRunnerClient from "./QuizRunnerClient";

export const metadata: Metadata = {
  title: "Take Quiz · Reinforce SST",
};

export default async function QuizDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <QuizRunnerClient quizId={id} />;
}
