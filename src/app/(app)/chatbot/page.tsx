import { requireUser } from "@/lib/auth";
import { Chatbot } from "@/components/chatbot/chatbot";

export const metadata = { title: "Chatbot" };

export default async function ChatbotPage() {
  const user = await requireUser();
  return <Chatbot userName={user.name} />;
}
