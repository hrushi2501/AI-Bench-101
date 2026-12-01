import { RecommendationForm } from "./recommendation-form";

export default function RecommendPage() {
  return (
    <main id="main-content" className="mx-auto max-w-3xl px-4 py-10">
      <h1 className="text-3xl font-semibold">Which model fits your task?</h1>
      <RecommendationForm />
    </main>
  );
}
